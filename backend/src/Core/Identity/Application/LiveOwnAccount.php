<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;

/** Recheck the session's rights and revision under the account lock before any own-account mutation. */
final readonly class LiveOwnAccount
{
    public function __construct(private Users $users, private PermissionCatalog $permissions)
    {
    }

    public function get(string $id, string $entry, ?int $version = null, ?string $targetEntry = null): User
    {
        $user = $this->users->byId($id);

        if (!$user instanceof User) {
            throw new AuthenticationCredentialsNotFoundException('The account has ended.');
        }
        $active = UserStatus::Active === $user->status();
        $sameSession = null === $version || $version === $user->securityVersion();

        if (!$active || !$sameSession) {
            throw new AuthenticationCredentialsNotFoundException('The account has ended.');
        }

        $actions = $this->permissions->actionsFor(...$user->profiles());
        $allowed = in_array($entry . '.access', $actions, true);
        $targetAllowed = null === $targetEntry || in_array($targetEntry . '.access', $actions, true);

        if (!$allowed || !$targetAllowed) {
            throw new AccessDeniedException();
        }

        return $user;
    }
}
