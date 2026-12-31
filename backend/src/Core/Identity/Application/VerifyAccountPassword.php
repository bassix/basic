<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\User;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Every current-password action spends the sign-in budget of the session's entry (R-95-35b). */
final readonly class VerifyAccountPassword
{
    public function __construct(
        private PasswordHasher $hasher,
        private LoginBudgets $budgets,
        #[Autowire(service: 'app.account_login.budgets')]
        private LoginBudgets $accountBudgets,
    ) {
    }

    public function __invoke(User $user, #[\SensitiveParameter] mixed $password, string $client, string $entry): bool
    {
        $budgets = 'account' === $entry ? $this->accountBudgets : $this->budgets;
        $email = $user->email()->value;
        $reserved = $budgets->admit($email, $client);

        try {
            $matches = \is_string($password) && $this->hasher->verify($user->passwordHash(), PlainPassword::fromString($password));
        } catch (InvalidPassword) {
            $matches = false;
        }
        $budgets->settle($email, !$matches, $reserved);

        return $matches;
    }
}
