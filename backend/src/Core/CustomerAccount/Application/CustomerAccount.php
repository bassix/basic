<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;

/**
 * The sign-in of one person as the customer area sees it: the ids of the account, the person and the customer, the
 * security version of the account and whether it may be used. `active` is true only for an `active` account of a
 * customer that is not in the trash (R-31-59). It carries no address and no password hash.
 */
final readonly class CustomerAccount
{
    public function __construct(
        public string $id,
        public PersonId $personId,
        public CustomerId $customerId,
        public int $securityVersion,
        public bool $active,
        public ?string $displayName,
    ) {
    }

    /** The same account at the security version a write of the caller has just produced. */
    public function at(int $securityVersion): self
    {
        return new self($this->id, $this->personId, $this->customerId, $securityVersion, $this->active, $this->displayName);
    }

    /**
     * Whether the person still is one of this customer, asked under the customer's lock: whoever comes from an account
     * read the customer before the lock (R-31-122).
     */
    public function belongsTo(CustomerId $customer): bool
    {
        return $this->customerId->value === $customer->value;
    }
}
