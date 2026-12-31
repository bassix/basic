<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;

use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;

use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * "Forgot password" (R-32-11, R-95-34, R-95-19): the caller answers the same 202 whatever happens here (R-95-15). Every
 * address takes the same steps up to the mail: budgets, lookup, a fresh token. Only an `active` account outside its
 * 15-minute cooldown gets a reset request and the mail `password-reset` with a link built from `APP_PUBLIC_BASE_URL`
 * (R-95-36), never from the request and sealed before it is queued (R-95-35); `pending` and `deactivated` accounts get
 * nothing and are never activated. The request beyond the free ones within 24 hours sends one notice
 * `password-reset-requests` to `systemRecipients`. Reload, cooldown check and write run under the account lock, so
 * parallel requests send one link and a deactivation that wins the lock stops it; the mails pass the queue budget
 * together or not at all.
 */
final readonly class RequestPasswordReset
{
    public const string MAIL = 'password-reset';

    public const string NOTICE = 'password-reset-requests';

    public const int COOLDOWN = 900;

    /** Looked up in place of input that is no address, or of an account that does not exist, so every path reads the same (R-95-15). */
    private const string NO_ADDRESS = 'no-account@invalid.invalid';

    private const string NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

    private string $linkBase;

    private string $publicBase;

    public function __construct(
        private ForgotBudgets $budgets,
        private Users $users,
        private PasswordResetRequests $requests,
        private LinkTokens $tokens,
        private StaffMails $mails,
        private MailAdmission $admission,
        private ClientKey $keys,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private FieldSealer $sealer,
        string $publicBaseUrl,
        private PermissionCatalog $permissions,
    ) {
        $this->publicBase = rtrim($publicBaseUrl, '/');
        $this->linkBase = rtrim($publicBaseUrl, '/') . '/admin/reset-password?token=';
    }

    /** @throws \App\Core\Shared\Application\Rejected 429 or 503 from the budgets, before the address is looked up */
    public function __invoke(string $client, mixed $email, string $entry = 'admin'): void
    {
        $address = \is_string($email) ? $email : '';
        $noticeWindow = $this->budgets->admit($address, $client, $entry);
        $found = $this->account($address);
        $now = $this->clock->now();
        $token = $this->tokens->issue(LinkPurpose::Reset, $now);
        // Every address takes the same steps up to the dispatch (R-95-15): a lock (of the account, or of the address
        // hash when there is none), the reload (of a fixed id that never exists when there is no account), the cooldown query, the queue admission and the transaction.
        $subject = $found instanceof User ? $found->id : $this->keys->emailKey($address);
        $lock = $this->locks->createLock($found instanceof User ? AcceptInvitation::lockKey($subject) : 'forgot-' . $subject);
        $lock->acquire(true);

        try {
            // Read again under the lock: a deactivation that committed meanwhile is seen here (R-95-35).
            $user = $this->users->byId($found instanceof User ? $found->id : self::NO_ACCOUNT);
            $active = $user instanceof User && UserStatus::Active === $user->status() && $this->allows($user, $entry) ? $user : null;
            $cooldown = $this->requests->requestedSince(
                'account' === $entry ? 'account:' . $subject : $subject,
                $now->modify('-' . self::COOLDOWN . ' seconds')
            );
            $outcome = $this->admission->within(function () use ($active, $token, $now, $cooldown, $noticeWindow, $entry): ?string {
                $request = null;
                $mails = [];

                if ($active instanceof User && !$cooldown) {
                    $request = PasswordResetRequest::issue(Uuid::v7()->toRfc4122(), $active, $token->hash, $token->expiresAt, $now, $entry);
                    $base = 'account' === $entry
                        ? $this->publicBase . AccountRoutes::path($active->locale(), 'reset') . '?token='
                        : $this->linkBase;
                    $fields = ['link' => $this->sealer->seal($base . $token->raw), 'expiresAt' => $this->mails->accountDate($token->expiresAt)];
                    $mails[] = $this->mails->to($active, self::MAIL, $request->id, $fields);
                }

                if ($active instanceof User && null !== $noticeWindow) {
                    // One notice per window: the record id repeats within it, so the dispatcher queues it once.
                    $noticeKey = ('account' === $entry ? 'account|' : '') . $active->id . '|' . $noticeWindow;
                    $noticeId = substr(hash('sha256', $noticeKey), 0, 32);
                    array_push($mails, ...$this->mails->toSystem(self::NOTICE, $noticeId, ['account' => $active->email()->value] + ([Profile::Customer] === $active->profiles() ? ['customerOnly' => '1'] : [])));
                }

                // The whole set fits into the queue budget or nothing is stored (R-95-18); the answer stays the same.
                if (!$this->admission->fits($mails)) {
                    return 'queue_full';
                }

                if ($request instanceof PasswordResetRequest) {
                    $this->requests->add($request);
                }
                $this->admission->dispatch($mails, $active?->id);

                return null;
            });
        } finally {
            $lock->release();
        }
        $this->log(match (true) {
            !$user instanceof User    => 'unknown',
            !$active instanceof User  => 'status',
            'queue_full' === $outcome => 'queue_full',
            $cooldown                 => 'cooldown',
            default                   => null,
        }, $user?->id);
    }

    private function allows(User $user, string $entry): bool
    {
        return Account::of($user, $this->permissions)->allowsEntry('account' === $entry ? 'account.access' : 'admin.access');
    }

    private function account(string $address): ?User
    {
        try {
            $email = EmailAddress::fromString($address);
        } catch (InvalidEmailAddress) {
            $email = null;
        }
        $user = $this->users->byEmail($email ?? EmailAddress::fromString(self::NO_ADDRESS));

        return $email instanceof EmailAddress ? $user : null;
    }

    private function log(?string $reason, ?string $userId): void
    {
        $this->securityLogger->info('Password reset requested.', array_filter(['event' => 'password_forgot', 'result' => null === $reason ? 'success' : 'ignored', 'reason' => $reason, 'userId' => $userId ?? 'unknown'], static fn (?string $value): bool => null !== $value));
    }
}
