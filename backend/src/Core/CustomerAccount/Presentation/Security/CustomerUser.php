<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Security;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use Symfony\Component\Security\Core\User\EquatableInterface;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * The signed-in customer account as the customer session stores it: the ids of the account, the person and the customer
 * and the security version of the sign-in, nothing else (no address, no hash). It has no roles and is no staff identity, so no staff
 * profile and no `admin.access` can ever be held (R-31-12). On every request the firewall reloads the account and
 * compares: a deviating version, a person who belongs to another customer now or an account that is no longer usable ends
 * the session.
 */
final readonly class CustomerUser implements UserInterface, EquatableInterface
{
    private function __construct(public string $id, public PersonId $personId, public CustomerId $customerId, public int $securityVersion, public bool $active)
    {
    }

    public static function of(CustomerAccount $account): self
    {
        return new self($account->id, $account->personId, $account->customerId, $account->securityVersion, $account->active);
    }

    public function getUserIdentifier(): string
    {
        return '' === $this->id ? throw new \LogicException('An account without an id.') : $this->id;
    }

    /** @return list<string> */
    public function getRoles(): array
    {
        return [];
    }

    public function isEqualTo(UserInterface $user): bool
    {
        return $user instanceof self && $this->active && $user->active
            && $user->id === $this->id && $user->personId->value === $this->personId->value && $user->customerId->value === $this->customerId->value && $user->securityVersion === $this->securityVersion;
    }
}
