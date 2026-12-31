<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;

/**
 * What a registration may know about the person of an address before the mailbox is proven (plan 31, R-31-08): that
 * there is one, whether the customer is in the trash, whether this is a private customer with one person, and the state of the
 * account. The ids are the keys that lead there and tie a notice to its owner for the erasure; nothing else is read.
 */
final readonly class AddressStanding
{
    /**
     * @param bool                                  $alone   the only person of the customer (R-31-125)
     * @param 'invited'|'active'|'deactivated'|null $account null for a person without an account
     */
    public function __construct(public PersonId $personId, public CustomerId $customerId, public bool $trashed, public bool $alone, public ?string $accountId, public ?string $account, public bool $privateCustomer)
    {
    }

    /** Registration must never attach to a company, even when the mailbox is its only one. */
    public function admitsRegistration(): bool
    {
        return $this->privateCustomer && $this->alone;
    }
}
