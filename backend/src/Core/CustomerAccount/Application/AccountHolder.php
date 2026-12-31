<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;

/**
 * A person with their account, if they have one, as staff actions and the acceptance of an invitation act on them.
 * Whether there is an account is said by `accountId`; `state` is null for a person without one and for an account
 * whose stored state this version does not know, which every action refuses.
 */
final readonly class AccountHolder
{
    /**
     * @param int           $revision    of the customer: what staff send as `version`
     * @param bool          $trashed     true for every customer that is not `active`
     * @param string        $email       empty for a person of a company without an address, who has no account (R-31-113)
     * @param ?string       $displayName the name the person may see of themselves, null while it is hidden
     * @param ?AccountState $returnsTo   the state a reactivation gives back; null when the account is not deactivated or
     *                                   the stored origin is not known
     */
    public function __construct(
        public PersonId $personId,
        public CustomerId $customerId,
        public int $revision,
        public bool $trashed,
        public string $email,
        public string $locale,
        public ?string $displayName,
        public ?string $accountId,
        public ?AccountState $state,
        public int $securityVersion,
        public ?AccountState $returnsTo,
    ) {
    }

    /** The id of the account, for a step that has made sure there is one. */
    public function account(): string
    {
        return $this->accountId ?? throw new \LogicException('A person without an account.');
    }

    /** Whether the person is one of this customer: staff name both in the path (R-31-138). */
    public function belongsTo(CustomerId $customer): bool
    {
        return $this->customerId->value === $customer->value;
    }
}
