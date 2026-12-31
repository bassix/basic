<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\Account;
use Symfony\Component\Security\Core\User\EquatableInterface;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * The signed-in account as the session stores it: the account id, the profiles as roles and the security version
 * of the login (R-32-30), nothing else (no address, no hash). On every request the firewall reloads the account and
 * compares: a deviating version or an account that is no longer `active` ends the session.
 */
final readonly class StaffUser implements AccountIdentity, EquatableInterface
{
    /** @param list<string> $roles */
    private function __construct(public string $id, private array $roles, public int $securityVersion, public bool $active)
    {
    }

    public static function of(Account $account): self
    {
        return new self($account->id, $account->profiles, $account->securityVersion, $account->active);
    }

    public function isActive(): bool
    {
        return $this->active;
    }

    public function getUserIdentifier(): string
    {
        return '' === $this->id ? throw new \LogicException('An account without an id.') : $this->id;
    }

    /** @return list<string> */
    public function getRoles(): array
    {
        return $this->roles;
    }

    public function isEqualTo(UserInterface $user): bool
    {
        return $user instanceof self && $this->active && $user->active
            && $user->id === $this->id && $user->securityVersion === $this->securityVersion;
    }
}
