<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Identity\Application\Area\AccountExports;
use App\Core\Shared\Application\Rejected;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/**
 * The data export (plan 31, section 13 and R-31-130) in two projections with the same keys: `customer`, `persons`, `contacts`
 * and `addresses`. Staff get one customer with everything and everybody, with who entered it and whether it was shared, also a
 * guest and one from the trash. A person gets what their account shows; the same bytes come out whether staff keep something
 * hidden or not (R-31-72). So the self projection leaves out when and by whom a record was made or changed: that alone would
 * tell of an entry by staff. No ids in either.
 *
 * `contacts` and `addresses` of the customer are not in the file of a person of a company: they hold data of others.
 *
 * Staff can also get the file of one contact person alone (#3050). It holds the fields of that person with a meaning of their
 * own (name, language, e-mail addresses, numbers) and what other contexts keep of them, their own words included
 * (`PersonFacts`). A text that staff or somebody else typed can speak of a colleague, so none is in the file, whatever it says:
 * no function, label, company name or address. Nothing is compared to find that out (#3060). Staff see those texts beside the
 * download (`PersonMentions`) and copy what is the person's.
 *
 * That file and the one of a private customer are handed to the person who asked. Whoever reads the mailbox today can be a
 * stranger to what was kept before staff gave the person this address (R-31-132), so what was created before
 * that moment stays out, whoever changed it later, and `leftOut` says since when and how much. The file of a company has everything; it is for staff.
 *
 * Everything is read to its end under the customer's lock, before the first byte goes out: an erasure comes before the
 * export, then there is none, or after it, then the file is whole. Staff name the version of the customer they have on the
 * screen and what the file was said to hold: anything else gets no file but a 409 (#3060, `ConfirmedExport`).
 */
final readonly class ExportCustomer
{
    public function __construct(
        private People $people,
        private PersonAddresses $addresses,
        private CustomerContacts $contacts,
        private CustomerRecordSet $records,
        private AccountExports $exports,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        #[Autowire('%kernel.project_dir%/var/data/customer-exports')]
        private string $directory,
    ) {
    }

    /**
     * The export by staff.
     *
     * @param string           $actor        the account that acts: its window is spent and the security log names it
     * @param \Closure(): void $stillAllowed runs under the lock before anything is read, and throws when that account may not have
     *                                       the file any more: the request can have waited, and its right can have ended
     * @param ConfirmedExport  $confirmed    what staff have on the screen
     *
     * @throws UnknownPerson
     * @throws Rejected      409 for another version or scope, 429 or 503 of the export window
     */
    public function ofCustomer(CustomerId $id, string $actor, \Closure $stillAllowed, ConfirmedExport $confirmed, bool $numbered = false): ExportSnapshot
    {
        return $this->locked($id, $actor, $stillAllowed, function () use ($id, $actor, $numbered, $confirmed): ExportSnapshot {
            $record = $this->people->find($id) ?? throw new UnknownPerson();
            $confirmed->requireFor($record->customer, ExportScope::of($record->customer, ExportScope::Company));

            if (!$record->customer->isCompany() && $record->person instanceof Person) {
                return $this->handedOut($record->customer, $record->person, $actor, $numbered ? ['customerNumber' => $record->customerNumber] : []);
            }

            return $this->whole($record->customer, $this->people->persons($id), Viewer::Staff, $actor, true, $numbered ? ['customerNumber' => $record->customerNumber] : []);
        });
    }

    /**
     * The export by staff of one contact person of a company, without the others and without what staff typed. The
     * only person of a private customer has the file of the customer.
     *
     * @param \Closure(): void $stillAllowed as for `ofCustomer`
     * @param ConfirmedExport  $confirmed    as for `ofCustomer`
     *
     * @throws UnknownPerson also for a person of another customer
     * @throws Rejected      409 for another version or scope, 429 or 503 of the export window
     */
    public function ofContactPerson(CustomerId $id, PersonId $personId, string $actor, \Closure $stillAllowed, ConfirmedExport $confirmed): ExportSnapshot
    {
        return $this->locked($id, $actor, $stillAllowed, function () use ($id, $personId, $actor, $confirmed): ExportSnapshot {
            $customer = ($this->people->find($id) ?? throw new UnknownPerson())->customer;
            $confirmed->requireFor($customer, ExportScope::of($customer, ExportScope::ContactPerson));
            $person = array_find($this->people->persons($id), static fn (Person $one): bool => $one->id === $personId->value) ?? throw new UnknownPerson();

            if (!$customer->isCompany()) {
                return $this->handedOut($customer, $person, $actor);
            }
            $this->exports->admit($actor);
            $contacts = array_values(array_filter($this->contacts->of($id), static fn (ContactDetail $one): bool => $one->personId === $person->id));
            $now = $this->since($person, $contacts);

            return ExportSnapshot::capture([
                'customer' => ['kind' => $customer->company()['kind']->value],
                'persons'  => [
                    array_diff_key($this->person($person, Viewer::Staff), ['function' => true])
                    + ['contacts' => array_map(static fn (ContactDetail $one): array => array_diff_key(self::contact($one, Viewer::Staff), ['label' => true]), $now)]
                    + $this->records->facts($personId, $person->heldSince),
                ],
            ] + $this->leftOut($person, \count($contacts) - \count($now), $this->records->facts(...)), $this->directory);
        }, $personId);
    }

    /**
     * The person's own export.
     *
     * @param string           $actor        the account of the person
     * @param \Closure(): void $stillAllowed the same, for the session of the person
     *
     * @throws UnknownPerson also for a customer in the trash
     * @throws Rejected      429 or 503 of the export window
     */
    public function ofPerson(PersonId $id, string $actor, \Closure $stillAllowed): ExportSnapshot
    {
        $customerId = $this->customerOf($id) ?? throw new UnknownPerson();

        return $this->locked($customerId, $actor, $stillAllowed, function () use ($id, $customerId, $actor): ExportSnapshot {
            $record = $this->people->person($id);

            if (!$record?->person instanceof Person || PersonStatus::Active !== $record->customer->status || $record->customer->id !== $customerId->value) {
                throw new UnknownPerson();
            }
            $customer = $record->customer;
            // While staff keep a company hidden from its only person, that person sees a private customer: a file without the
            // address book would tell of the company.
            $private = !$customer->isCompany() || (!$customer->visibleToHolder() && 1 === \count($this->people->persons($customerId)));

            return $this->whole($customer, [$record->person], Viewer::Self, $actor, $private);
        });
    }

    /**
     * Sends the export; the security log says whether it arrived whole.
     *
     * @param callable(): void $consume
     * @param ?PersonId        $person  whose file it is, when staff asked for one contact person
     */
    public function stream(CustomerId $id, string $actor, callable $consume, ?PersonId $person = null): void
    {
        try {
            $consume();
        } catch (\Throwable $failure) {
            $this->audit($id, $actor, 'failure', $person);

            throw $failure;
        }
        $this->audit($id, $actor, 'success', $person);
    }

    public function customerOf(PersonId $id): ?CustomerId
    {
        $record = $this->people->person($id);

        return $record instanceof PersonRecord ? new CustomerId($record->customer->id) : null;
    }

    /**
     * The file of a private customer for staff.
     *
     * @param array{customerNumber?: ?string} $number
     */
    private function handedOut(Customer $customer, Person $person, string $actor, array $number = []): ExportSnapshot
    {
        $this->exports->admit($actor);
        $id = new CustomerId($customer->id);
        $book = $this->addresses->book($id);
        $contacts = $this->contacts->of($id);
        [$contactsNow, $addressesNow] = [$this->since($person, $contacts), $this->since($person, $book->addresses)];

        return ExportSnapshot::capture($number + [
            'customer'  => $this->customer($customer, Viewer::Staff),
            'persons'   => [$this->personWith($person, $contactsNow, Viewer::Staff, $person->heldSince)],
            'contacts'  => $this->contactsOf(null, $contactsNow, Viewer::Staff),
            'addresses' => $this->rows($addressesNow, $book, Viewer::Staff),
        ] + $this->leftOut($person, \count($contacts) - \count($contactsNow) + \count($book->addresses) - \count($addressesNow), fn (PersonId $one, ?\DateTimeImmutable $since): array => $this->records->export($one, Viewer::Staff, $since)), $this->directory);
    }

    /**
     * What was created after staff gave the person the present address; a later change of an older entry does not count.
     *
     * @template T of ContactDetail|PersonAddress
     *
     * @param list<T> $rows
     *
     * @return list<T>
     */
    private function since(Person $person, array $rows): array
    {
        return array_values(array_filter($rows, static fn (ContactDetail|PersonAddress $row): bool => $person->holds($row->createdAt)));
    }

    /**
     * Staff have to know that the file is not everything, and can look at the rest in the administration.
     *
     * @param int                                                           $rows    contact details and addresses that stay out
     * @param \Closure(PersonId, ?\DateTimeImmutable): array<string, mixed> $records what the file holds of other contexts, since a moment
     *
     * @return array{leftOut?: array{reason: string, before: string, records: int}} nothing when nothing stays out
     */
    private function leftOut(Person $person, int $rows, \Closure $records): array
    {
        if (!$person->heldSince instanceof \DateTimeImmutable) {
            return [];
        }
        $id = new PersonId($person->id);
        $missing = $rows + self::entries($records($id, null)) - self::entries($records($id, $person->heldSince));

        return 0 === $missing ? [] : ['leftOut' => [
            'reason'  => 'Staff entered or corrected the e-mail address of this person. What was kept before that can belong to somebody else.',
            'before'  => $person->heldSince->format(\DATE_ATOM),
            'records' => $missing,
        ]];
    }

    /** @param iterable<array-key, mixed> $sections the items of every list in it */
    private static function entries(iterable $sections): int
    {
        $count = 0;

        foreach ($sections as $key => $value) {
            $count += (\is_int($key) ? 1 : 0) + (is_iterable($value) ? self::entries($value) : 0);
        }

        return $count;
    }

    /**
     * @param \Closure(): void           $stillAllowed before anything is read, and before the window is spent
     * @param \Closure(): ExportSnapshot $read
     */
    private function locked(CustomerId $id, string $actor, \Closure $stillAllowed, \Closure $read, ?PersonId $person = null): ExportSnapshot
    {
        $lock = $this->locks->createLock('customer-' . $id->value);
        $lock->acquire(true);

        try {
            $stillAllowed();

            return $read();
        } catch (\Throwable $failure) {
            $this->audit($id, $actor, 'failure', $person);

            throw $failure;
        } finally {
            $lock->release();
        }
    }

    /**
     * @param array{customerNumber?: ?string} $number
     * @param list<Person>                    $persons
     * @param bool                            $all     whether the file holds what belongs to the customer as a whole
     */
    private function whole(Customer $customer, array $persons, Viewer $viewer, string $actor, bool $all, array $number = []): ExportSnapshot
    {
        $this->exports->admit($actor);
        $id = new CustomerId($customer->id);
        $contacts = array_values(array_filter($this->contacts->of($id), static fn (ContactDetail $one): bool => Viewer::Staff === $viewer || $one->visibleToHolder()));

        return ExportSnapshot::capture($number + ['customer' => $this->customer($customer, $viewer), 'persons' => array_map(
            fn (Person $person): array => $this->personWith($person, $contacts, $viewer, Viewer::Self === $viewer ? $person->heldSince : null),
            $persons,
        )] + ($all ? ['contacts' => $this->contactsOf(null, $contacts, $viewer), 'addresses' => $this->book($id, $viewer)] : []), $this->directory);
    }

    /**
     * The person with everything kept under them. The person's own fields come first: no provider can replace one of them.
     *
     * @param list<ContactDetail> $contacts of the customer, those the viewer sees
     * @param ?\DateTimeImmutable $since    only what other contexts keep since then, null for all of it
     *
     * @return array<string, mixed>
     */
    private function personWith(Person $person, array $contacts, Viewer $viewer, ?\DateTimeImmutable $since): array
    {
        return $this->person($person, $viewer) + ['contacts' => $this->contactsOf($person->id, $contacts, $viewer)] + $this->records->export(new PersonId($person->id), $viewer, $since);
    }

    /**
     * @param ?string             $person   null for those of the customer itself
     * @param list<ContactDetail> $contacts
     *
     * @return list<array<string, ?string>>
     */
    private function contactsOf(?string $person, array $contacts, Viewer $viewer): array
    {
        return array_map(
            static fn (ContactDetail $one): array => self::contact($one, $viewer),
            array_values(array_filter($contacts, static fn (ContactDetail $one): bool => $one->personId === $person)),
        );
    }

    /** @return array<string, ?string> */
    private function customer(Customer $customer, Viewer $viewer): array
    {
        ['kind' => $kind, 'companyName' => $company, 'vatId' => $vat] = Viewer::Staff === $viewer ? $customer->company() : $customer->seenByHolder();
        $fields = ['kind' => $kind->value, 'companyName' => $company, 'vatId' => $vat];

        return Viewer::Self === $viewer ? $fields : $fields + [
            'status'    => $customer->status->value,
            'source'    => $customer->source->value,
            'sharedAt'  => $customer->sharedAt?->format(\DATE_ATOM),
            'createdAt' => $customer->createdAt->format(\DATE_ATOM),
            'updatedAt' => $customer->updatedAt->format(\DATE_ATOM),
            'trashedAt' => $customer->trashedAt?->format(\DATE_ATOM),
        ];
    }

    /** @return array<string, ?string> */
    private function person(Person $person, Viewer $viewer): array
    {
        $seen = Viewer::Staff === $viewer || $person->visibleToHolder();
        $fields = [
            PersonInput::ADDRESS => $person->email,
            'firstName'          => $seen ? $person->firstName : null,
            'lastName'           => $seen ? $person->lastName : null,
            'language'           => $person->locale,
            'confirmedAt'        => $person->verifiedAt?->format(\DATE_ATOM),
        ];

        return Viewer::Self === $viewer ? $fields : $fields + ['function' => $person->function] + self::entry($person->profileSource->value, $person->sharedAt, $person->createdAt, $person->updatedAt);
    }

    /** @return array<string, ?string> */
    private static function contact(ContactDetail $contact, Viewer $viewer): array
    {
        $fields = ['kind' => $contact->kind->value, 'value' => $contact->value, 'label' => $contact->label];

        return Viewer::Self === $viewer ? $fields : $fields + self::entry($contact->source->value, $contact->sharedAt, $contact->createdAt, $contact->updatedAt);
    }

    /** @return list<array<string, bool|string|null>> */
    private function book(CustomerId $id, Viewer $viewer): array
    {
        $book = $this->addresses->book($id);
        $seen = Viewer::Self === $viewer ? $book->forHolder() : $book;

        return $this->rows($seen->addresses, $seen, $viewer);
    }

    /**
     * @param list<PersonAddress> $addresses
     *
     * @return list<array<string, bool|string|null>>
     */
    private function rows(array $addresses, PersonBook $book, Viewer $viewer): array
    {
        return array_map(static fn (PersonAddress $address): array => $address->postal->values() + self::use($address, $book)
            + (Viewer::Self === $viewer ? [] : self::entry($address->source->value, $address->sharedAt, $address->createdAt, $address->updatedAt)), $addresses);
    }

    /** @return array{source: string, sharedAt: ?string, createdAt: string, updatedAt: string} */
    private static function entry(string $source, ?\DateTimeImmutable $sharedAt, \DateTimeImmutable $createdAt, \DateTimeImmutable $updatedAt): array
    {
        return ['source' => $source, 'sharedAt' => $sharedAt?->format(\DATE_ATOM), 'createdAt' => $createdAt->format(\DATE_ATOM), 'updatedAt' => $updatedAt->format(\DATE_ATOM)];
    }

    /** @return array{isDefaultBilling: bool, isDefaultShipping: bool} */
    private static function use(PersonAddress $address, PersonBook $book): array
    {
        return ['isDefaultBilling' => $address->id === $book->billing, 'isDefaultShipping' => $address->id === $book->shipping];
    }

    private function audit(CustomerId $id, string $actor, string $result, ?PersonId $person = null): void
    {
        $this->securityLogger->info('Customer export.', ['event' => 'customer_exported', 'result' => $result, 'actorId' => $actor, 'customerId' => $id->value] + ($person instanceof PersonId ? ['personId' => $person->value] : []));
    }
}
