<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use Symfony\Component\Security\Core\Exception\UnsupportedUserException;
use Symfony\Component\Security\Core\Exception\UserNotFoundException;
use Symfony\Component\Security\Core\User\UserInterface;
use Symfony\Component\Security\Core\User\UserProviderInterface;

/**
 * Reloads the session's account from `customer_account` on every request of the customer firewall (R-31-10): a
 * deactivated or deleted account, a trashed customer or a raised security version takes effect at the next request.
 * A staff identity is refused, whatever session carried it.
 *
 * @implements UserProviderInterface<CustomerUser>
 */
final readonly class CustomerUserProvider implements UserProviderInterface
{
    public function __construct(private CustomerAccounts $accounts)
    {
    }

    public function refreshUser(UserInterface $user): CustomerUser
    {
        if (!$user instanceof CustomerUser) {
            throw new UnsupportedUserException();
        }

        return $this->loadUserByIdentifier($user->id);
    }

    public function supportsClass(string $class): bool
    {
        return CustomerUser::class === $class;
    }

    public function loadUserByIdentifier(string $identifier): CustomerUser
    {
        $account = $this->accounts->find($identifier);

        if (!$account instanceof CustomerAccount) {
            throw new UserNotFoundException();
        }

        return CustomerUser::of($account);
    }
}
