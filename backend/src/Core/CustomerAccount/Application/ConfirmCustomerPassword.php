<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\LoginBudgets;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * Checks the current password of a signed-in customer (plan 31, section 6.1, L-STEPUP): for the step-up of a remembered
 * session, a new password, a new e-mail address and the closing of the account. It spends the sign-in windows of the
 * account, so guessing here and guessing at the sign-in share one budget. A password of an impossible length is
 * refused without hashing and counts as a failed attempt. The comparison runs under the customer lock, and the account
 * must still be usable at the security version the session was signed in with, by a person of the locked customer
 * (R-31-122).
 */
final readonly class ConfirmCustomerPassword
{
    public function __construct(
        private CustomerAccounts $accounts,
        private PasswordHasher $hasher,
        #[Autowire(service: 'app.customer_login.budgets')]
        private LoginBudgets $budgets,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
    ) {
    }

    /** @throws Rejected 422 `validation` with `invalid` on the named field; 429 or 503 of the sign-in windows */
    public function __invoke(string $accountId, int $securityVersion, #[\SensitiveParameter] mixed $password, string $client, string $field = 'password'): CustomerCredentials
    {
        $found = $this->accounts->credentialsById($accountId) ?? throw self::refused($field);
        $lock = $this->locks->createLock(CustomerSignIn::lockKey($found->account->customerId));
        $lock->acquire(true);

        try {
            return $this->held($found->account->customerId, $accountId, $securityVersion, $password, $client, $field);
        } finally {
            $lock->release();
        }
    }

    /**
     * The same check for a caller that already holds the lock of this customer.
     *
     * @throws Rejected as above
     */
    public function held(CustomerId $customer, string $accountId, int $securityVersion, #[\SensitiveParameter] mixed $password, string $client, string $field = 'password'): CustomerCredentials
    {
        $current = $this->accounts->credentialsById($accountId) ?? throw self::refused($field);
        $reservedAt = $this->budgets->admit($current->email, $client);
        $matches = $this->matches($current, $password) && $current->account->active && $current->account->securityVersion === $securityVersion && $current->account->belongsTo($customer);
        $this->budgets->settle($current->email, !$matches, $reservedAt);

        return $matches ? $current : throw self::refused($field);
    }

    public static function refused(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }

    private function matches(CustomerCredentials $current, #[\SensitiveParameter] mixed $password): bool
    {
        try {
            return $this->hasher->verify($current->passwordHash, PlainPassword::fromString(\is_string($password) ? $password : ''));
        } catch (InvalidPassword) {
            return false;
        }
    }
}
