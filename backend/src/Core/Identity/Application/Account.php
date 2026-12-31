<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;

/**
 * What the session and `GET /api/me` know of a staff account (R-32-32): never the password hash. `permissions` are the
 * effective actions of the profiles from the catalog; `securityVersion` and `active` decide whether a session stays valid.
 * `localeChosen` says whether the person fixed the admin language in the profile; otherwise the admin follows the website.
 */
final readonly class Account
{
    /**
     * @param list<string> $profiles
     * @param list<string> $permissions
     */
    public function __construct(
        public string $id,
        public string $email,
        public string $displayName,
        public string $locale,
        public array $profiles,
        public array $permissions,
        public int $securityVersion,
        public bool $active,
        public bool $localeChosen = false,
    ) {
    }

    public static function of(User $user, PermissionCatalog $catalog): self
    {
        $profiles = $user->profiles();

        return new self(
            $user->id,
            $user->email()->value,
            $user->displayName() ?? '',
            $user->locale(),
            array_map(static fn (Profile $profile): string => $profile->value, $profiles),
            $catalog->actionsFor(...$profiles),
            $user->securityVersion(),
            UserStatus::Active === $user->status(),
            $user->localeChosen(),
        );
    }

    /** Staff share the profile session, but the website entry requires the public role. */
    public function allowsEntry(string $action): bool
    {
        return \in_array($action, $this->permissions, true)
            && ('account.access' !== $action || \in_array(Profile::Customer->value, $this->profiles, true));
    }

    /** A details revision excludes sign-in timestamps and unconfirmed address requests. */
    public function version(): string
    {
        return hash('sha256', json_encode([
            $this->id,
            $this->displayName,
            $this->locale,
            $this->localeChosen,
            $this->securityVersion,
        ], \JSON_THROW_ON_ERROR));
    }
}
