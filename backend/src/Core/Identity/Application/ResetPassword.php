<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;

use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;

/**
 * Redeems a reset link once (R-32-11, R-95-34, R-95-35): after the redemption budget the token must belong to an unused,
 * unexpired request of an `active` account with an unchanged security version; then the password passes the policy (a
 * refusal or an outage of the leaked-password check consumes nothing) and is hashed. Under the account lock `user-<id>`
 * request and account are read and checked again; one transaction marks the request used, stores the hash, raises the
 * security version (every session and every other open link of the account ends, R-32-30) and queues the neutral
 * notice `password-reset-notice` without token or password when the queue budget has room (R-95-18; a full queue skips
 * only the notice, never the reset). Every refusal of the link is the same 410 `link_invalid`.
 */
final readonly class ResetPassword
{
    public const string NOTICE = 'password-reset-notice';

    public function __construct(
        private PasswordResetRequests $requests,
        private Users $users,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $budget,
        private PasswordPolicy $policy,
        private PasswordHasher $hasher,
        private StaffMails $mails,
        private MailAdmission $admission,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private SaveAccessChange $accessChanges,
    ) {
    }

    /** @throws Rejected 410 `link_invalid`, 422 `validation` or `password_check_unavailable`, 429, 503 */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] mixed $password, string $entry = 'admin'): void
    {
        $this->budget->admit(LinkPurpose::Reset, $client, $entry);
        $hash = $this->tokens->hashOf(LinkPurpose::Reset, $token);
        $request = $this->check($hash, $entry);
        $passwordHash = $this->hasher->hash(($this->policy)('password', $password));

        $lock = $this->locks->createLock(AcceptInvitation::lockKey($request->userId));
        $lock->acquire(true);

        try {
            // Read before the transaction, as in AcceptInvitation: every change of the account holds this lock.
            $current = $this->check($hash, $entry);
            $user = $this->users->byId($current->userId) ?? throw new \LogicException('The checked account vanished.');

            if (!$this->tokens->matches(LinkPurpose::Reset, $token, $current->tokenHash)) {
                throw $this->refused('unknown', $current->userId);
            }
            $current->redeem($user, $this->clock->now());
            $user->changePassword($passwordHash);
            $noticed = $this->admission->within(function () use ($current, $user): bool {
                $this->requests->save($current);
                $this->accessChanges->save($user);
                $notice = [$this->mails->to($user, self::NOTICE, $current->id)];

                // A full queue must not cost the reset itself (R-95-18): the reset commits, the notice is left out.
                if (!$this->admission->fits($notice)) {
                    return false;
                }
                $this->admission->dispatch($notice);

                return true;
            });
        } finally {
            $lock->release();
        }
        $this->securityLogger->info('Password reset.', ['event' => 'password_reset', 'result' => 'success', 'userId' => $request->userId]);

        if (!$noticed) {
            $this->securityLogger->warning('Password reset notice not queued: the mail queue is full.', ['event' => 'password_reset_notice', 'result' => 'queue_full', 'userId' => $request->userId]);
        }
    }

    private function check(?string $hash, string $entry): PasswordResetRequest
    {
        $request = null === $hash ? null : $this->requests->byTokenHash($hash);

        if (!$request instanceof PasswordResetRequest || $request->entry !== $entry) {
            throw $this->refused('unknown', null);
        }
        $reason = $request->refusal($this->users->byId($request->userId), $this->clock->now());

        return null === $reason ? $request : throw $this->refused($reason, $request->userId);
    }

    private function refused(string $reason, ?string $userId): Rejected
    {
        $this->securityLogger->info('Password reset refused.', ['event' => 'password_reset', 'result' => 'failure', 'reason' => $reason, 'userId' => $userId ?? 'unknown']);

        return new Rejected(Rejection::LinkInvalid);
    }
}
