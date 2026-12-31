<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * An admin invites staff (R-32-31 steps 1 to 4 and 8): one transaction creates the `pending` account without a password,
 * the invitation (only the token's hash, 48 h) and the mail `invitation` with a link built from `APP_PUBLIC_BASE_URL`
 * (R-95-36). Profiles are exactly the chosen ones, `ROLE_ADMIN` never by default; an address in use (also in a race,
 * decided by the unique constraint) is never changed. Renewing revokes every open invitation and issues a new one,
 * revoking ends them at once; both work only on `pending` accounts and hold the account lock `user-<id>`. A mail that
 * does not fit into the queue budget refuses the whole change with 429 (R-95-18).
 */
final readonly class StaffInvitations
{
    public const string MAIL = 'invitation';

    private const array FIELDS = ['email', 'displayName', 'locale', 'profiles'];

    private string $linkBase;
    private string $siteBase;

    public function __construct(
        private \App\Core\Shared\Application\CustomerIdentityClaims $directory,
        private \App\Core\Shared\Application\AntiSpam\ClientKey $keys,
        private Users $users,
        private Invitations $invitations,
        private LinkTokens $tokens,
        private StaffMails $mails,
        private MailAdmission $admission,
        private SiteBrandReader $brand,
        private Transaction $transaction,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private FieldSealer $sealer,
        private CustomerWriteGuard $customerGuard,
        private \App\Core\Shared\Application\CustomerRegistrationMode $registration,
        private \App\Core\Shared\Application\ModuleGate $modules,
        string $publicBaseUrl,
    ) {
        $this->linkBase = rtrim($publicBaseUrl, '/') . '/admin/invitation?token=';
        $this->siteBase = rtrim($publicBaseUrl, '/');
    }

    /**
     * @param ?string                 $actorId the inviting admin, null for the first admin from the console (R-32-12)
     * @param array<array-key, mixed> $input   `email`, optional `displayName` and `locale`, at least one of `profiles`
     *
     * @return string the id of the new account
     *
     * @throws Rejected          422 `invalid_request` for other members, `validation` for bad values; 429 for a full queue
     * @throws EmailAlreadyInUse
     */
    public function invite(?string $actorId, array $input): string
    {
        $user = $this->pending($input);

        return $this->create($actorId, $user);
    }

    /** @param array<array-key, mixed> $input */
    public function inviteCustomer(string $actorId, array $input): string
    {
        $this->customerGuard->actorActions($actorId, 'customers.invite');
        $this->requireInvitations();

        if (array_key_exists('profiles', $input)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $user = $this->pending($input, true);
        $email = $user->email()->value;
        $claim = $this->locks->createLock('customer-email-' . $this->keys->emailKey($email));
        $claim->acquire(true);

        try {
            if ($this->directory->claimed($email)) {
                throw new EmailAlreadyInUse();
            }

            return $this->create($actorId, $user);
        } finally {
            $claim->release();
        }
    }

    /** @throws UnknownAccount|Rejected 422 `validation` (`status` `not_pending`) for an active or deactivated account, 429 for a full queue */
    public function renew(string $actorId, string $userId, ?CustomerWrite $customer = null): void
    {
        $this->underLock($userId, function (User $user) use ($actorId, $customer): void {
            if ($actorId === $user->id) {
                throw new Rejected(Rejection::OwnAccount);
            }

            $this->admission->within(function () use ($user, $actorId, $customer): void {
                $this->revokeOpen($user->id);

                if ($customer instanceof CustomerWrite) {
                    $this->requireInvitations();
                    $user->endSessions();
                    $this->users->save($user);
                }
                $this->issue($user, $actorId);
            });
        }, $actorId, $customer);
        $this->log('invitation_renewed', $actorId, $userId);
    }

    /** @throws UnknownAccount|Rejected 422 as for renew(); an account without an open invitation stays as it is */
    public function revoke(string $actorId, string $userId): void
    {
        $this->underLock($userId, fn (User $user) => $this->transaction->run(fn () => $this->revokeOpen($user->id)));
        $this->log('invitation_revoked', $actorId, $userId);
    }

    private function requireInvitations(): void
    {
        if (!$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
            throw new UnknownAccount();
        }

        if ('off' === $this->registration->current()) {
            throw new Rejected(Rejection::RegistrationClosed);
        }
    }

    private function create(?string $actorId, User $user): string
    {

        $existing = $this->users->byEmail($user->email());

        if ($existing instanceof User) {
            throw $this->conflict($actorId, existing: $existing);
        }

        try {
            $this->admission->within(function () use ($user, $actorId): void {
                $this->users->add($user);

                if ([Profile::Customer] === $user->profiles()) {
                    $this->requireInvitations();
                }
                $this->issue($user, $actorId);
            });
        } catch (EmailAlreadyInUse $exception) {
            throw $this->conflict($actorId, $exception);
        }
        $this->log('invitation_created', $actorId, $user->id);

        return $user->id;
    }

    /** @param callable(User): mixed $work */
    private function underLock(string $userId, callable $work, ?string $actorId = null, ?CustomerWrite $customer = null): void
    {
        $lock = $this->locks->createLock(AcceptInvitation::lockKey($userId));
        $lock->acquire(true);

        try {
            $user = $this->users->byId($userId) ?? throw new UnknownAccount();

            if (is_string($actorId) && $customer instanceof CustomerWrite) {
                $this->customerGuard->check($actorId, $user, $customer);
            }

            if (!$customer instanceof CustomerWrite && [Profile::Customer] === $user->profiles()) {
                throw new UnknownAccount();
            }

            if (UserStatus::Pending !== $user->status()) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'status', 'code' => 'not_pending']]);
            }
            $work($user);
        } finally {
            $lock->release();
        }
    }

    private function revokeOpen(string $userId): void
    {
        foreach ($this->invitations->openFor($userId) as $invitation) {
            $invitation->revoke($this->clock->now());
            $this->invitations->save($invitation);
        }
    }

    private function issue(User $user, ?string $actorId): void
    {
        $now = $this->clock->now();
        $token = $this->tokens->issue(LinkPurpose::Invite, $now);
        $invitation = Invitation::issue(Uuid::v7()->toRfc4122(), $user, $token->hash, $token->expiresAt, $actorId, $now);
        $occasion = [Profile::Customer] === $user->profiles() ? 'account-invitation' : self::MAIL;
        $link = 'account-invitation' === $occasion
            ? $this->siteBase . \App\Core\Shared\Application\AccountRoutes::path($user->locale(), 'invite') . '?token=' . $token->raw
            : $this->linkBase . $token->raw;
        $mail = $this->mails->to($user, $occasion, $invitation->id, [
            'link'      => $this->sealer->seal($link),
            'expiresAt' => $this->mails->accountDate($token->expiresAt),
        ]);

        // Thrown inside the transaction: account, revocations and invitation roll back with the refused mail.
        if (!$this->admission->fits([$mail])) {
            throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
        }
        $this->invitations->add($invitation);
        $this->admission->dispatch([$mail]);
    }

    /** @param array<array-key, mixed> $input */
    private function pending(array $input, bool $customer = false): User
    {
        if ([] !== array_diff(array_keys($input), self::FIELDS)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $violations = [];
        $email = $this->email($input['email'] ?? null, $violations);
        $name = $this->displayName($input['displayName'] ?? null, $violations);
        $locale = $input['locale'] ?? $this->defaultLocale();
        $profiles = $customer ? [Profile::Customer] : $this->profiles($input['profiles'] ?? null, $violations);

        if (!\is_string($locale) || !\in_array($locale, User::LOCALES, true)) {
            $violations[] = ['field' => 'locale', 'code' => 'invalid'];
        }

        if ([] !== $violations || !$email instanceof EmailAddress || !\is_string($locale) || [] === $profiles) {
            throw new Rejected(Rejection::Validation, violations: $violations);
        }

        return User::pending(Uuid::v7()->toRfc4122(), $email, $profiles, $name, $locale, $this->clock->now());
    }

    /** @param list<array<string, string>> $violations */
    private function email(mixed $email, array &$violations): ?EmailAddress
    {
        try {
            $address = EmailAddress::fromString(\is_string($email) ? $email : '');

            // The invitation mail must reach it: an address the mail layer refuses is 422 here, never 500 in the transaction.
            return MailConfiguration::isAddress($address->value) ? $address : throw new InvalidEmailAddress('The e-mail address cannot receive mail.');
        } catch (InvalidEmailAddress) {
            $violations[] = ['field' => 'email', 'code' => null === $email || '' === $email ? 'required' : 'invalid'];

            return null;
        }
    }

    /** @param list<array<string, string>> $violations */
    private function displayName(mixed $name, array &$violations): ?string
    {
        try {
            return null === $name || \is_string($name) ? User::displayNameFrom($name) : throw new \InvalidArgumentException();
        } catch (\InvalidArgumentException) {
            $violations[] = ['field' => 'displayName', 'code' => \is_string($name) && mb_strlen(trim($name)) > User::DISPLAY_NAME_MAX_LENGTH ? 'too_long' : 'invalid'];

            return null;
        }
    }

    /**
     * Exactly the chosen profiles: none, or an unknown name, refuses the invitation; nothing is added (R-32-31 step 1).
     *
     * @param list<array<string, string>> $violations
     *
     * @return list<Profile>
     */
    private function profiles(mixed $names, array &$violations): array
    {
        $profiles = \is_array($names) && array_is_list($names) ? array_map(static fn (mixed $name): ?Profile => \is_string($name) ? Profile::tryFrom($name) : null, $names) : [null];

        if ([] === $profiles || \in_array(null, $profiles, true) || \in_array(Profile::Customer, $profiles, true)) {
            $violations[] = ['field' => 'profiles', 'code' => [] === (array) $names ? 'required' : 'invalid'];

            return [];
        }

        return array_values($profiles);
    }

    private function defaultLocale(): string
    {
        $locale = ($this->brand)()?->defaultLocale;

        return null !== $locale && \in_array($locale, User::LOCALES, true) ? $locale : 'en';
    }

    private function conflict(?string $actorId, ?\Throwable $previous = null, ?User $existing = null): EmailAlreadyInUse
    {
        $this->securityLogger->info('Staff invitation refused.', [
            'event'   => 'invitation_created', 'result' => 'failure', 'reason' => 'email_in_use',
            'actorId' => $actorId, 'userId' => $existing?->id,
        ]);

        $kind = match (true) {
            !$existing instanceof User                               => 'account',
            UserStatus::Trash === $existing->status()                => 'trash',
            in_array(Profile::Customer, $existing->profiles(), true) => 'customer',
            default                                                  => 'staff',
        };

        return new EmailAlreadyInUse($previous, $existing?->id, $kind);
    }

    private function log(string $event, ?string $actorId, string $userId): void
    {
        $this->securityLogger->info('Staff invitation changed.', ['event' => $event, 'result' => 'success', 'actorId' => $actorId, 'userId' => $userId]);
    }
}
