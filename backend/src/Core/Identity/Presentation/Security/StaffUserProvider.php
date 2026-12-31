<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\FindAccount;
use Symfony\Component\Security\Core\Exception\UnsupportedUserException;
use Symfony\Component\Security\Core\Exception\UserNotFoundException;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;

/**
 * Reloads the session's account from the database on every request of the staff firewall, so a raised
 * `securityVersion` takes effect at the next request in whichever PHP process serves it (R-32-30).
 *
 * @implements UserProviderInterface<StaffUser>
 */
final readonly class StaffUserProvider implements UserProviderInterface
{
    public function __construct(private FindAccount $accounts)
    {
    }

    public function refreshUser(UserInterface $user): StaffUser
    {
        if (!$user instanceof StaffUser) {
            throw new UnsupportedUserException();
        }

        return $this->loadUserByIdentifier($user->id);
    }

    public function supportsClass(string $class): bool
    {
        return StaffUser::class === $class;
    }

    public function loadUserByIdentifier(string $identifier): StaffUser
    {
        $account = ($this->accounts)($identifier);

        if (!$account instanceof Account) {
            throw new UserNotFoundException();
        }

        return StaffUser::of($account);
    }
}
