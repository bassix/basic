<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;

/**
 * A customer as staff read it: the customer, one of its persons, and the state of that person's account when one exists.
 * `People::find` gives the main person, which only a company can be without; `People::person` the one that was asked for.
 */
final readonly class PersonRecord
{
    /** The states of an account that this version knows. */
    public const array STATES = ['invited', 'active', 'deactivated'];

    /** An account whose stored state is none of them: it still is an account, and every rule for one holds. */
    public const string UNKNOWN = 'unknown';

    /**
     * @param array<string,mixed>|null                        $holder             directory account holder when different from the main person
     * @param 'invited'|'active'|'deactivated'|'unknown'|null $account            null only for a person without an account:
     *                                                                            the row of the account decides, never its state
     * @param ?\DateTimeImmutable                             $invitedAt          when staff last sent the invitation to the account
     * @param ?string                                         $accountId          never part of an answer
     * @param ?string                                         $invitationDelivery what became of the newest invitation of an `invited` account
     */
    public function __construct(public Customer $customer, public ?Person $person, public ?string $account = null, public ?\DateTimeImmutable $lastLoginAt = null, public ?\DateTimeImmutable $invitedAt = null, public ?string $accountId = null, public ?string $invitationDelivery = null, public ?string $customerNumber = null, public int $personCount = 0, public ?array $holder = null, public ?string $matchedPerson = null, public ?string $directoryContact = null)
    {
    }

    public function canManagePersons(): bool
    {
        return $this->customer->isCompany() && PersonStatus::Active === $this->customer->status;
    }

    /** R-31-120, for a record with the main person. */
    public function name(): string
    {
        return CustomerName::of($this->customer->companyName, $this->person?->firstName, $this->person?->lastName, $this->person?->email);
    }

    public function withDelivery(?string $delivery): self
    {
        return new self($this->customer, $this->person, $this->account, $this->lastLoginAt, $this->invitedAt, $this->accountId, $delivery, $this->customerNumber, $this->personCount, $this->holder, $this->matchedPerson, $this->directoryContact);
    }
}
