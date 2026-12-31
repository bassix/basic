<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;

/** The rows of the contact details (plan 31, 4.1): `customer_contact`. */
interface CustomerContacts
{
    /** @return list<ContactDetail> those of the customer and of all its persons, the oldest first */
    public function of(CustomerId $id): array;

    public function add(ContactDetail $contact): void;

    /** A changed contact detail. An e-mail address it no longer holds is forgotten by its block when nothing else needs it (R-31-136). */
    public function update(ContactDetail $contact): void;

    /** A missing one is a finished removal. The block of a removed e-mail address is treated as by `update`. */
    public function remove(CustomerId $customer, string $contactId): void;

    /** How many customers outside the trash have this normalized address, as a person's or as a contact detail (R-31-135). */
    public function customersWithAddress(string $address): int;

    /**
     * Staff share what they entered for one person, with the invitation (R-31-73). Runs inside the caller's transaction,
     * after `People::replace`.
     */
    public function shareOf(PersonId $id, \DateTimeImmutable $now): void;
}
