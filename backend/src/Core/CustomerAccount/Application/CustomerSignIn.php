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
use Symfony\Component\Lock\LockFactory;

/**
 * Checks the credentials of a customer sign-in (plan 31, R-31-56). Lengths first: an address over 254 or a password
 * outside 8 to 128 characters is refused before any lookup or hashing. Then exactly one Argon2id verification for every
 * address, with or without a person or an account, and no lock is held or waited for while it runs: two attempts at
 * the same instant take the same time whether the address has an account or not, so neither the single answer nor a
 * pair of answers tells the states apart. Only an `active` account of a customer that is not in the trash (R-31-59)
 * with a matching password gets through.
 *
 * Only a matching password reaches the customer lock, the one staff changes take. Under it the account is read again
 * and must be the same one, still active, with the same password hash and the same security version, and its person one
 * of the customer that is locked (R-31-122), so somebody trashed or deactivated at the same instant, or whose password was
 * replaced, is not signed in.
 */
final readonly class CustomerSignIn
{
    public function __construct(
        private CustomerAccounts $accounts,
        private PasswordHasher $hasher,
        private Clock $clock,
        private LockFactory $locks,
    ) {
    }

    /** @throws CustomerSignInFailed */
    public function __invoke(string $email, #[\SensitiveParameter] string $password): CustomerAccount
    {
        try {
            $address = EmailAddress::fromString($email);
            $plain = PlainPassword::fromString($password);
        } catch (InvalidEmailAddress|InvalidPassword) {
            throw new CustomerSignInFailed('invalid_input');
        }
        $found = $this->accounts->credentialsOf($address->value);
        // The one comparison, for every address and before any lock. Without a hash the hasher compares with a fixed
        // one of the same cost and answers false.
        $matches = $this->hasher->verify($found?->passwordHash, $plain);

        if (!$found instanceof CustomerCredentials) {
            throw new CustomerSignInFailed('unknown');
        }

        if (!$found->account->active) {
            throw new CustomerSignInFailed('inactive', $found->account->id);
        }

        if (!$matches) {
            throw new CustomerSignInFailed('wrong_password', $found->account->id);
        }
        $lock = $this->locks->createLock(self::lockKey($found->account->customerId));
        $lock->acquire(true);

        try {
            $current = $this->accounts->credentialsOf($address->value);

            if (!$current instanceof CustomerCredentials || !$this->unchanged($found, $current)) {
                throw new CustomerSignInFailed('changed', $found->account->id);
            }

            // The lock makes the read above final while it holds. The statement is final without it: it records the
            // sign-in only for the account and the customer as they were just read.
            if (!$this->accounts->signedIn($current->account->id, $current->account->securityVersion, $this->clock->now())) {
                throw new CustomerSignInFailed('changed', $found->account->id);
            }

            return $current->account;
        } finally {
            $lock->release();
        }
    }

    public static function lockKey(CustomerId $customer): string
    {
        return 'customer-' . $customer->value;
    }

    /** The account the password was compared with is the one that is signed in: same id, customer, state, version and hash. */
    private function unchanged(CustomerCredentials $checked, CustomerCredentials $current): bool
    {
        return $current->account->id === $checked->account->id
            && $current->account->belongsTo($checked->account->customerId)
            && $current->account->active
            && $current->account->securityVersion === $checked->account->securityVersion
            && null !== $checked->passwordHash
            && null !== $current->passwordHash
            && hash_equals($checked->passwordHash, $current->passwordHash);
    }
}
