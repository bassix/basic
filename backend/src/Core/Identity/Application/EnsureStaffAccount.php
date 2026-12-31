<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\UnknownProfile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use App\Core\Site\Application\SiteBrandReader;
use Symfony\Component\Uid\Uuid;

/**
 * One active staff account with exactly the given profiles, for the non-production role accounts of the QA registry (#941).
 * It only ever touches addresses of the reserved fiction domains (`*.invalid`, `*.example`, example.com/org/net), so a
 * real person's account can never be created, rotated or reassigned by it. An account that already works is kept: the
 * caller proves it by handing over the password it holds, which is checked against the hash and never changed. Only a
 * missing account is created, and only with `$repair` is an account that does not work (wrong password, other profiles,
 * not yet active) brought back. With `$rotate` an existing active account receives a new generated password on the same user
 * (same id, profiles untouched, nothing deactivated; a missing account is refused, never created; #2057). A caller that stores the new password first passes it as `$newPassword`; then nothing is generated or returned. Only an administrator can explicitly reactivate a deactivated account; this repair command refuses it.
 */
final readonly class EnsureStaffAccount
{
    public function __construct(
        private Users $users,
        private PasswordHasher $hasher,
        private PasswordGenerator $passwords,
        private SiteBrandReader $brand,
        private Clock $clock,
        private SaveAccessChange $accessChanges,
    ) {
    }

    /**
     * @param list<string> $profileNames profile names such as ROLE_EDITORIAL
     *
     * @return array{status: 'created'|'ok'|'repaired'|'rotated', password?: string} the password only when one was generated
     *
     * @throws InvalidAccountData
     * @throws StaffAccountRefused
     */
    public function __invoke(string $email, array $profileNames, #[\SensitiveParameter] ?string $knownPassword = null, bool $repair = false, bool $revealPassword = false, bool $rotate = false, #[\SensitiveParameter] ?string $newPassword = null): array
    {
        try {
            $profiles = array_map(Profile::fromName(...), array_values(array_unique($profileNames)));
        } catch (UnknownProfile $exception) {
            throw new InvalidAccountData($exception->getMessage(), 0, $exception);
        }

        if ([] === $profiles) {
            throw new InvalidAccountData('Give at least one profile.');
        }

        try {
            $address = EmailAddress::fromString($email);
        } catch (InvalidEmailAddress $exception) {
            throw InvalidAccountData::from($exception);
        }

        if (!$this->reserved($address->value)) {
            throw new StaffAccountRefused('Only reserved fiction addresses (example.*, *.example, *.invalid) can be ensured.');
        }
        $user = $this->users->byEmail($address);

        if (!$user instanceof User && $rotate) {
            throw new StaffAccountRefused('There is no such account to rotate; create it with ensure (without --rotate).');
        }

        if (!$user instanceof User) {
            $this->mayReveal($revealPassword);
            $password = $this->passwords->generate();
            $this->users->add(User::active(Uuid::v7()->toRfc4122(), $address, $profiles, $this->hasher->hash($password), ($this->brand)()->defaultLocale ?? 'en', $this->clock->now()));

            return ['status' => 'created', 'password' => $password->reveal()];
        }

        if (UserStatus::Trash === $user->status()) {
            throw new StaffAccountRefused('The account is in the trash; restore it before ensuring it.');
        }

        if (UserStatus::Deactivated === $user->status()) {
            throw new StaffAccountRefused('The account is deactivated; an administrator must explicitly reactivate it.');
        }

        if ($rotate) {
            if (UserStatus::Active !== $user->status()) {
                throw new StaffAccountRefused('The account is not active; bring it back with --repair before rotating it.');
            }

            if (null !== $newPassword) {
                // The caller chose and already stored the new password (write-ahead, #2057): nothing is generated or revealed.
                try {
                    $user->changePassword($this->hasher->hash(PlainPassword::fromString($newPassword)));
                } catch (InvalidPassword $exception) {
                    throw new InvalidAccountData($exception->getMessage(), 0, $exception);
                }
                $this->accessChanges->save($user);

                return ['status' => 'rotated'];
            }
            $this->mayReveal($revealPassword);
            $password = $this->passwords->generate();
            $user->changePassword($this->hasher->hash($password));
            $this->accessChanges->save($user);

            return ['status' => 'rotated', 'password' => $password->reveal()];
        }

        if ($this->works($user, $profiles, $knownPassword)) {
            return ['status' => 'ok'];
        }

        if (!$repair) {
            throw new StaffAccountRefused('The account exists but does not match; repeat with --repair to bring it back.');
        }
        $this->mayReveal($revealPassword);
        $password = $this->passwords->generate();
        $hash = $this->hasher->hash($password);

        if (UserStatus::Pending === $user->status()) {
            $user->activate($hash);
        } else {
            $user->changePassword($hash);
        }
        $user->assign($profiles);
        $this->accessChanges->save($user);

        return ['status' => 'repaired', 'password' => $password->reveal()];
    }

    /**
     * Read-only credential check (#2057): does this password authenticate this EXISTING reserved account? It writes nothing,
     * creates nothing and does not look at profiles or status, so recovery of an interrupted rotation can never change the
     * application. `missing` means there is no such account.
     *
     * @return array{status: 'valid'|'invalid'|'missing'}
     *
     * @throws InvalidAccountData
     * @throws StaffAccountRefused
     */
    public function check(string $email, #[\SensitiveParameter] ?string $password): array
    {
        try {
            $address = EmailAddress::fromString($email);
        } catch (InvalidEmailAddress $exception) {
            throw InvalidAccountData::from($exception);
        }

        if (!$this->reserved($address->value)) {
            throw new StaffAccountRefused('Only reserved fiction addresses (example.*, *.example, *.invalid) can be checked.');
        }
        $user = $this->users->byEmail($address);

        if (!$user instanceof User) {
            return ['status' => 'missing'];
        }

        try {
            return ['status' => null !== $password && $this->hasher->verify($user->passwordHash(), PlainPassword::fromString($password)) ? 'valid' : 'invalid'];
        } catch (InvalidPassword) {
            return ['status' => 'invalid'];
        }
    }

    /** A generated password has to go somewhere: without the explicit request nothing is created or changed. */
    private function mayReveal(bool $revealPassword): void
    {
        if (!$revealPassword) {
            throw new StaffAccountRefused('A password would be generated; repeat with --show-password to receive it (the registry helper does).');
        }
    }

    /** @param non-empty-list<Profile> $profiles */
    private function works(User $user, array $profiles, #[\SensitiveParameter] ?string $knownPassword): bool
    {
        if (null === $knownPassword || UserStatus::Active !== $user->status()) {
            return false;
        }
        $wanted = array_map(static fn (Profile $profile): string => $profile->value, $profiles);
        $current = array_map(static fn (Profile $profile): string => $profile->value, $user->profiles());
        sort($wanted);
        sort($current);

        try {
            return $wanted === $current && $this->hasher->verify($user->passwordHash(), PlainPassword::fromString($knownPassword));
        } catch (InvalidPassword) {
            return false;
        }
    }

    private function reserved(string $address): bool
    {
        $domain = strtolower(substr($address, (int) strrpos($address, '@') + 1));

        return \in_array($domain, ['example.com', 'example.org', 'example.net'], true) || str_ends_with($domain, '.invalid') || str_ends_with($domain, '.example');
    }
}
