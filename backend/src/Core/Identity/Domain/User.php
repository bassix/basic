<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

use App\Core\Shared\Domain\AccountName;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\EmailAddress;

/**
 * A personal staff account (R-32-10): the normalized unique e-mail address, an Argon2id hash (none while `pending`),
 * one or more fixed profiles, the status, the language of the admin and the mails, and the security version that every
 * session compares against (R-32-30, starts at 1). Ids are UUID v7 strings created by the application layer.
 */
class User
{
    public const int FIRST_SECURITY_VERSION = 1;

    /** The languages of the admin and of the mails to staff (R-32-03), independent of the locales the website offers. */
    public const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public const int DISPLAY_NAME_MAX_LENGTH = AccountName::MAX_LENGTH;

    private string $email;

    /** @var list<string> */
    private array $profiles;

    private ?\DateTimeImmutable $lastLoginAt = null;

    private ?\DateTimeImmutable $registeredAt = null;

    private bool $registrationExpired = false;

    private int $version = 1;

    /** The state to undo to; authentication always uses status, never this value. */
    private ?UserStatus $priorStatus = null;

    private ?UserStatus $deactivatedFrom = null;

    /** When the person chose the admin language in the own profile; null while the admin follows the website's language. */
    private ?\DateTimeImmutable $localeChosenAt = null;

    /** @param non-empty-list<Profile> $profiles */
    private function __construct(
        public readonly string $id,
        EmailAddress $email,
        private ?string $displayName,
        private ?string $passwordHash,
        array $profiles,
        private UserStatus $status,
        private string $locale,
        private int $securityVersion,
        public readonly \DateTimeImmutable $createdAt,
    ) {
        $this->email = $email->value;
        $this->profiles = $this->names($profiles);
    }

    public function version(): int
    {
        return $this->version;
    }

    public function registrationExpired(): bool
    {
        return $this->registrationExpired;
    }

    /**
     * An account that may log in at once with the given hash: the first admin from the console (R-32-12).
     *
     * @param non-empty-list<Profile> $profiles
     */
    public static function active(string $id, EmailAddress $email, array $profiles, string $passwordHash, string $locale, \DateTimeImmutable $createdAt): self
    {
        return new self($id, $email, null, $passwordHash, $profiles, UserStatus::Active, $locale, self::FIRST_SECURITY_VERSION, $createdAt);
    }

    /**
     * An invited account (R-32-31): no password hash until the invitation is accepted, so it cannot sign in.
     *
     * @param non-empty-list<Profile> $profiles
     */
    public static function pending(string $id, EmailAddress $email, array $profiles, ?string $displayName, string $locale, \DateTimeImmutable $createdAt): self
    {
        return new self($id, $email, self::displayNameFrom($displayName), null, $profiles, UserStatus::Pending, $locale, self::FIRST_SECURITY_VERSION, $createdAt);
    }

    /** Public registration cannot choose profiles. */
    public static function registered(string $id, EmailAddress $email, ?string $name, string $locale, \DateTimeImmutable $at): self
    {
        $user = self::pending($id, $email, [Profile::Customer], $name, $locale, $at);
        $user->registeredAt = $at;

        return $user;
    }

    public function wasRegistered(): bool
    {
        return $this->registeredAt instanceof \DateTimeImmutable;
    }

    public function registrationCanResume(): bool
    {
        return $this->wasRegistered() && $this->registrationExpired && UserStatus::Pending === $this->restorationStatus() && null === $this->passwordHash;
    }

    /** Start of the current confirmation period; createdAt preserves the original account creation time. */
    public function registeredAt(): ?\DateTimeImmutable
    {
        return $this->registeredAt;
    }

    public function resumeRegistration(\DateTimeImmutable $now): void
    {
        if (!$this->registrationCanResume()) {
            throw new \LogicException('Only an expired registration may resume.');
        }
        $this->restore($now);
    }

    public function expireRegistration(): void
    {
        if (!$this->wasRegistered() || UserStatus::Pending !== $this->status || null !== $this->passwordHash) {
            throw new \LogicException('Only unconfirmed registrations expire.');
        }
        $this->trash();
        $this->registrationExpired = true;
    }

    public function email(): EmailAddress
    {
        return EmailAddress::fromString($this->email);
    }

    public function displayName(): ?string
    {
        return $this->displayName;
    }

    public function passwordHash(): ?string
    {
        return $this->passwordHash;
    }

    /** @return list<Profile> */
    public function profiles(): array
    {
        return array_map(Profile::fromName(...), $this->profiles);
    }

    public function status(): UserStatus
    {
        return $this->status;
    }

    public function locale(): string
    {
        return $this->locale;
    }

    public function securityVersion(): int
    {
        return $this->securityVersion;
    }

    /** The last successful sign-in, shown in the user list (R-32-34); null until the first. */
    public function lastLoginAt(): ?\DateTimeImmutable
    {
        return $this->lastLoginAt;
    }

    public function signedIn(\DateTimeImmutable $now): void
    {
        $this->lastLoginAt = $now;
    }

    /**
     * The own display name (R-32-33): trimmed, empty means none; no line breaks or other control characters, at most 100
     * characters. Neither this nor the language touches the security version (R-32-30).
     *
     * @throws \InvalidArgumentException
     */
    public static function displayNameFrom(?string $displayName): ?string
    {
        $raw = trim($displayName ?? '');
        $name = ComposedText::of($raw);

        if (1 !== preg_match('/^\P{Cc}*$/u', $name) || max(mb_strlen($raw), mb_strlen($name)) > self::DISPLAY_NAME_MAX_LENGTH) {
            throw new \InvalidArgumentException(\sprintf('A display name has at most %d characters and no control characters.', self::DISPLAY_NAME_MAX_LENGTH));
        }

        return '' === $name ? null : $name;
    }

    public function rename(?string $displayName): void
    {
        $this->displayName = self::displayNameFrom($displayName);
    }

    public function speak(string $locale): void
    {
        $this->locale = \in_array($locale, self::LOCALES, true) ? $locale : throw new \InvalidArgumentException('The language is not one of the seven admin languages.');
    }

    /** Whether the person chose the admin language in the own profile: it then wins over the language of the website. */
    public function localeChosen(): bool
    {
        return $this->localeChosenAt instanceof \DateTimeImmutable;
    }

    /** The own profile fixes the admin language (R-32-33): the admin speaks it whatever language the website shows. */
    public function chooseLocale(string $locale, \DateTimeImmutable $at): void
    {
        $this->speak($locale);
        $this->localeChosenAt = $at;
    }

    /** The own profile hands the admin language back to the website: the admin follows the language the website passes on. */
    public function followWebsiteLocale(): void
    {
        $this->localeChosenAt = null;
    }

    /** A new password hash ends every session of the account (R-32-30): the security version goes up by one. */
    public function changePassword(string $passwordHash): void
    {
        $this->passwordHash = $passwordHash;
        ++$this->securityVersion;
    }

    /** Only the confirmed link may change the sign-in address; associations remain bound to the account id. */
    public function changeEmail(EmailAddress $email): void
    {
        if (UserStatus::Active !== $this->status) {
            throw new \LogicException('Only an active account can change its address.');
        }
        $this->email = $email->value;
        ++$this->securityVersion;
    }

    /**
     * The accepted invitation sets the own password and activates the account (R-32-31 step 7). Only a `pending` account
     * can be activated, never a `deactivated` one (R-95-35); the version goes up, so every other open link of the account ends.
     */
    public function activate(string $passwordHash): void
    {
        if (UserStatus::Pending !== $this->status) {
            throw new \LogicException('Only a pending account can be activated.');
        }
        $this->status = UserStatus::Active;
        $this->passwordHash = $passwordHash;
        ++$this->securityVersion;
    }

    /**
     * An admin assigns the profiles (R-32-34): a different set ends every session and every open link of the account
     * (R-32-30), the same set changes nothing. A deactivated account keeps its profiles until an administrator reactivates it.
     *
     * @param non-empty-list<Profile> $profiles
     *
     * @return bool whether anything changed
     */
    public function assign(array $profiles): bool
    {
        if (\in_array($this->status, [UserStatus::Deactivated, UserStatus::Trash], true)) {
            throw new \LogicException('A deactivated or trashed account keeps its profiles.');
        }
        $names = $this->names($profiles);
        sort($names);
        $current = $this->profiles;
        sort($current);

        if ($names === $current) {
            return false;
        }
        $this->profiles = $this->names($profiles);
        ++$this->securityVersion;

        return true;
    }

    /**
     * Offboarding (R-32-31 step 9, R-32-36): the account can no longer sign in, every session and open link ends; no
     * token reactivates it (R-95-35). A deactivated account stays as it is.
     *
     * @return bool whether anything changed
     */
    public function deactivate(): bool
    {
        if (UserStatus::Trash === $this->status) {
            throw new \LogicException('Restore an account before changing its state.');
        }

        if (UserStatus::Deactivated === $this->status) {
            return false;
        }
        $this->deactivatedFrom = $this->status;
        $this->status = UserStatus::Deactivated;
        ++$this->securityVersion;

        return true;
    }

    /** An explicit admin decision; old sessions and links stay invalid, credentials and profiles stay unchanged. */
    public function reactivate(): bool
    {
        if (UserStatus::Deactivated !== $this->status) {
            throw new \LogicException('Only a deactivated account can be reactivated.');
        }
        $this->status = $this->reactivationStatus() ?? throw new \LogicException('No reactivation state.');
        $this->deactivatedFrom = null;
        ++$this->securityVersion;

        return true;
    }

    public function reactivationStatus(): ?UserStatus
    {
        if (UserStatus::Deactivated !== $this->status) {
            return null;
        }

        return $this->deactivatedFrom ?? (null === $this->passwordHash ? UserStatus::Pending : UserStatus::Active);
    }

    public function restorationStatus(): ?UserStatus
    {
        return UserStatus::Trash === $this->status ? $this->priorStatus : null;
    }

    public function isActiveAdmin(): bool
    {
        return UserStatus::Active === $this->status && \in_array(Profile::Admin->value, $this->profiles, true);
    }

    public function trash(): bool
    {
        if (UserStatus::Trash === $this->status) {
            return false;
        }
        $this->registrationExpired = false;
        $this->priorStatus = $this->status;
        $this->status = UserStatus::Trash;
        ++$this->securityVersion;

        return true;
    }

    public function endSessions(): bool
    {
        ++$this->securityVersion;

        return true;
    }

    /** Q10: the person's staff access and its security version stay intact when customer access ends. */
    public function closeCustomerProfile(): void
    {
        $staff = array_values(array_filter($this->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile));

        if (UserStatus::Active !== $this->status || [] === $staff || !in_array(Profile::Customer, $this->profiles(), true)) {
            throw new \LogicException('Only a mixed active account can end customer access.');
        }
        $this->profiles = $this->names($staff);
    }

    /** Module erasure also covers mixed accounts that are inactive or in trash. */
    public function removeCustomerProfile(): void
    {
        $staff = array_values(array_filter($this->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile));

        if ([] === $staff || !\in_array(Profile::Customer, $this->profiles(), true)) {
            throw new \LogicException('Expected a mixed account.');
        }
        $this->profiles = $this->names($staff);
        ++$this->securityVersion;
    }

    /** Restore the prior state and restart a pending registration's period; old sessions and links stay dead. */
    public function restore(\DateTimeImmutable $now): bool
    {
        if (UserStatus::Trash !== $this->status || !$this->priorStatus instanceof UserStatus || UserStatus::Trash === $this->priorStatus) {
            throw new \LogicException('The account has no restorable prior state.');
        }

        // Reuse registeredAt as the start of the current 14-day confirmation period.
        if ($this->wasRegistered() && UserStatus::Pending === $this->priorStatus) {
            $this->registeredAt = $now;
        }
        $this->registrationExpired = false;
        $this->status = $this->priorStatus;
        $this->priorStatus = null;
        ++$this->securityVersion;

        return true;
    }

    /**
     * @param list<Profile> $profiles
     *
     * @return list<string>
     */
    private function names(array $profiles): array
    {
        if ([] === $profiles) {
            throw new EmptyProfileSet('An account needs at least one profile.');
        }

        foreach ($profiles as $profile) {
            if (!$profile instanceof Profile) {
                throw new UnknownProfile('Every profile must be a Profile.');
            }
        }

        return array_values(array_unique(array_map(static fn (Profile $profile): string => $profile->value, $profiles)));
    }
}
