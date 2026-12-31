<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\InvalidPassword;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Psr\Log\LoggerInterface;

/**
 * Gives a customer whom staff added an account with a password, for hosts that try the customer area before the
 * invitation exists (#2513). The customer must exist and be outside the trash. One transaction writes the account; the
 * unique key on the customer makes a second account impossible. Only an active account gets a new password: an
 * invited or deactivated one, or one in a state this version does not know, is named in the answer and stays as it is, so the command never accepts an invitation
 * and never undoes a deactivation. Every outcome that touched or found an account leaves one line in the security
 * log with the account id, because this command creates credentials.
 */
final readonly class GrantCustomerAccount
{
    public function __construct(
        private CustomerAccounts $accounts,
        private RegistrationLocks $locks,
        private PasswordHasher $hasher,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @return 'created'|'updated'|'invited'|'deactivated'|'unknown_state'|'invalid_email'|'invalid_password'|'unknown_customer' */
    public function __invoke(string $email, #[\SensitiveParameter] string $password): string
    {
        try {
            $address = EmailAddress::fromString($email);
        } catch (InvalidEmailAddress) {
            return 'invalid_email';
        }

        try {
            $hash = $this->hasher->hash(PlainPassword::fromString($password));
        } catch (InvalidPassword) {
            return 'invalid_password';
        }

        // The address, then the customer, as everything that starts from an address. Between the look-up and the lock the person can
        // have moved to another address or the customer to the trash, so the store finds the person again under both.
        $granted = $this->locks->address($address->value, function () use ($address, $hash): ?array {
            $customer = $this->accounts->standingOf($address->value)?->customerId;

            return $customer instanceof CustomerId ? $this->locks->customer($customer, fn (): ?array => $this->accounts->grant($address->value, $customer, $hash, $this->clock->now())) : null;
        });

        if (null === $granted) {
            return 'unknown_customer';
        }
        [$outcome, $accountId] = $granted;
        $done = \in_array($outcome, ['created', 'updated'], true);
        $this->securityLogger->notice('Customer account granted from the console.', [
            'event'     => 'customer_account_granted',
            'result'    => $done ? 'success' : 'refused',
            'outcome'   => $outcome,
            'accountId' => $accountId,
        ]);

        return $outcome;
    }
}
