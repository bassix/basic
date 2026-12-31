<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Shared\Application\AdminListWindow;

/**
 * The customers and their persons (plan 31, 4.1), in the tables `customer` and `customer_person`. A customer is the one
 * who buys, a person is somebody of it; the two ids have a type each, because one in place of the other finds nobody or
 * the wrong records (R-31-118, R-31-124).
 */
interface People
{
    /** Only a transient lock refusal permits a retry after the whole transaction rolled back. */
    public function retryable(\Throwable $error): bool;

    /** Identity's Customer profile, including trash and mixed profiles. */
    public function legacyOwner(string $email): ?string;

    /** @return array{id: string, status: string}|null */
    public function legacyCustomer(string $email): ?array;

    /** The customer with its main person. */
    public function find(CustomerId $id): ?PersonRecord;

    /** @return list<PersonRecord> Main first. An empty company has one row with a null person. */
    public function members(CustomerId $id): array;

    /** This person with its customer. */
    public function person(PersonId $id): ?PersonRecord;

    /** @return list<Person> every person of the customer, the oldest first */
    public function persons(CustomerId $id): array;

    /**
     * The person who holds a normalized address, also with the customer in the trash: the address stays theirs until the
     * deletion.
     *
     * @return array{person: PersonId, customer: CustomerId, trashed: bool, persons: int}|null `persons` counts all of that customer
     */
    public function holderOf(string $email): ?array;

    /**
     * @param ?Person $main null only for a company without a person
     *
     * @throws PersonExists when the unique index refuses the address
     */
    public function add(Customer $customer, ?Person $main): void;

    /**
     * Compare and set on the revision of `$before`, first and before every other row (R-31-123); false when another write
     * came first, and nothing is written then. `$person` is a changed person of this customer. A changed address clears
     * `shared_at` of the customer and of every person, address and contact detail of it (R-31-132). Moving the customer to
     * the trash raises the security version of every account of its persons (R-31-126).
     *
     * @throws PersonExists when the unique index refuses a changed address
     */
    public function replace(Customer $customer, Customer $before, ?Person $person = null): bool;

    /**
     * A further person, after `replace()` in the same transaction. A customer without a main person gets it (R-31-112).
     *
     * @throws PersonExists when the unique index refuses the address
     */
    public function addPerson(Person $person): void;

    /** A changed person with the address of before, after `replace()` in the same transaction. */
    public function updatePerson(Person $person): void;

    /**
     * Staff gave this person an address, a new or a corrected one: called in the same transaction, after the row of the
     * person is written. The mailbox may belong to somebody else, so nothing of the former holder is shown there
     * (R-31-132): the name and the contact details of the person become staff-entered and unshared, and so does everything of
     * the customer, unless another person of it has an active account and would lose sight of it. The person remembers the
     * moment (`heldSince`).
     */
    public function addressGiven(Person $person, \DateTimeImmutable $at): void;

    /** A person moved to an address they proved: what staff shared with the customer is withdrawn (R-31-132). */
    public function withdrawShares(CustomerId $id): void;

    /**
     * One person with their contact details and account, after `replace()` in the same transaction; a missing person is a
     * finished deletion. The oldest other person becomes the main person when this one was it (R-31-112). The customer
     * stays, also without a person.
     */
    public function erasePerson(PersonId $id): void;

    /**
     * The compare of a permanent deletion, inside its transaction: true when the customer still is in the trash at
     * this revision. The row is then held until the transaction ends, so no restore comes between this answer and
     * `erase()`.
     */
    public function holdTrashed(CustomerId $id, int $revision): bool;

    /**
     * Contact details, addresses, accounts, persons and customer, in this order; a missing customer is a finished
     * deletion. The session rows are not part of it: `endSessions()` removes them.
     */
    public function erase(CustomerId $id): void;

    /**
     * The session rows of the sign-ins of these persons go with them (R-31-59), so no id of an erased person waits
     * for the garbage collection. One pass over the session table for all ids. A session names its person and its customer:
     * by the person a colleague stays signed in (R-31-126), by the customer every person of it is signed out.
     *
     * @param list<CustomerId|PersonId> $ids
     */
    public function endSessions(array $ids): void;

    /**
     * One row for each customer, with its main person. Name and address of the search and of the order are those of
     * R-31-120 and R-31-141.
     *
     * @param ''|'person'|'company'        $kind
     * @param ''|'guest'|'account'|'trash' $view      `account`: at least one person has an account
     * @param string                       $sort      one of PersonDirectory::SORTS
     * @param 'asc'|'desc'                 $direction
     *
     * @return array{items: ($combined is true ? list<PersonRecord|LegacyCustomer> : list<PersonRecord>), counts: array{all: int, guest: int, account: int, trash: int}}
     */
    public function page(AdminListWindow $window, string $search, string $locale, string $kind, string $view, string $sort, string $direction, bool $combined = false, bool $accounts = true): array;

    public function count(): int;

    /** @return iterable<string> the ids of all customers, trashed ones included */
    public function ids(): iterable;
}
