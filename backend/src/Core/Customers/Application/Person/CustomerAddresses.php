<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The address book of a customer, for staff and for the customer (plan 31, 8.3 and section 10). Every call names the
 * customer, and an address of another customer is unknown (R-31-61). With the viewer `self` hidden rows are unknown
 * too (R-31-72); the caller passes the id of the signed-in customer then, never one from the request.
 *
 * The version of the list is the customer's revision for staff. For the customer it is a value over what they see, so a
 * change that is hidden from them neither refuses their write nor shows in a number (#2826); their write still runs
 * under the revision and the lock.
 *
 * A write takes the customer's lock, and inside one transaction first compares and raises the customer's revision and
 * then writes the rows, so two writes on one revision cannot both happen (R-31-62). Trashed customers are read by staff
 * and written by nobody. The security log names the event, the actor and the ids, never a postal value.
 */
final readonly class CustomerAddresses
{
    public function __construct(
        private People $people,
        private PersonAddresses $addresses,
        private CustomerContacts $contacts,
        private AddressInput $input,
        private Transaction $transaction,
        private LockFactory $locks,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * The book as the viewer sees it (plan 31, section 10), with the version a write has to name. Who entered an
     * address and whether it was shared is told to staff alone.
     *
     * @return array{items: list<array<string, bool|string|null>>, total: int, max: int, shareMax: int, version: int}
     */
    public function list(CustomerId $customer, Viewer $viewer): array
    {
        $owner = $this->customer($customer, $viewer);
        $book = $this->seen($this->addresses->book($customer), $viewer);
        $items = array_map(static function (PersonAddress $address) use ($book, $viewer): array {
            $item = ['id' => $address->id] + $address->postal->values() + [
                'isDefaultBilling'  => $address->id === $book->billing,
                'isDefaultShipping' => $address->id === $book->shipping,
            ];

            return Viewer::Self === $viewer ? $item : $item + [
                'source'    => $address->source->value,
                'sharedAt'  => $address->sharedAt?->format(\DATE_ATOM),
                'createdAt' => $address->createdAt->format(\DATE_ATOM),
                'updatedAt' => $address->updatedAt->format(\DATE_ATOM),
            ];
        }, $book->addresses);

        return ['items' => $items, 'total' => \count($items), 'max' => PersonBook::LIMIT, 'shareMax' => PersonBook::SHARE_LIMIT, 'version' => $this->version($owner, $book, $viewer)];
    }

    /** R-31-68: the postal value for an order; a later edit or deletion does not reach it. */
    public function copy(CustomerId $customer, string $addressId, Viewer $viewer): PostalAddress
    {
        $this->customer($customer, $viewer);
        $book = $this->seen($this->addresses->book($customer), $viewer);

        return ($book->find($addressId) ?? throw new UnknownAddress())->postal;
    }

    /**
     * @param array<array-key, mixed> $body  `version` and the postal fields
     * @param ?\Closure(): void       $guard runs under the lock before anything is read and throws to refuse the write
     *
     * @return array{id: string, version: int}
     */
    public function add(CustomerId $customer, Viewer $viewer, string $actor, array $body, ?\Closure $guard = null): array
    {
        [$version, $fields] = $this->input->versioned($body);
        $postal = $this->input->postal($fields);
        $id = Uuid::v7()->toRfc4122();

        $details = ['addressId' => $id];

        return ['id' => $id, 'version' => $this->write('customer_address_added', $customer, $viewer, $actor, $version, null, function (PersonBook $book, \DateTimeImmutable $now) use ($customer, $viewer, $postal, $id, &$details): \Closure {
            if ($book->full($viewer->source())) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'addresses', 'code' => 'too_many']]);
            }
            $address = new PersonAddress($id, $customer->value, $viewer->source(), null, $postal, $now, $now);
            $next = $book->added($address);
            $moved = array_keys(array_filter([PersonBook::BILLING => $next->billing !== $book->billing, PersonBook::SHIPPING => $next->shipping !== $book->shipping]));

            if ([] !== $moved) {
                $details['defaultFor'] = $moved;
            }

            return function () use ($address, $next, $book, $customer): void {
                $this->addresses->add($address);

                if ([$next->billing, $next->shipping] !== [$book->billing, $book->shipping]) {
                    $this->addresses->point($customer, $next->billing, $next->shipping);
                }
            };
        }, $details, $guard)];
    }

    /**
     * A partial change: what is not sent stays.
     *
     * @param array<array-key, mixed> $body  `version` and at least one postal field
     * @param ?\Closure(): void       $guard as for `add`
     *
     * @return array{id: string, version: int}
     */
    public function change(CustomerId $customer, string $addressId, Viewer $viewer, string $actor, array $body, ?\Closure $guard = null): array
    {
        [$version, $fields] = $this->input->versioned($body);

        if ([] === $fields) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return ['id' => $addressId, 'version' => $this->write('customer_address_changed', $customer, $viewer, $actor, $version, $addressId, function (PersonBook $book, \DateTimeImmutable $now) use ($addressId, $viewer, $fields): ?\Closure {
            $before = $book->find($addressId) ?? throw new UnknownAddress();
            $after = $before->changed($this->input->postal($fields + $before->postal->values(), $before->postal), $viewer->source(), $now);

            return $after === $before ? null : fn () => $this->addresses->update($after);
        }, guard: $guard)];
    }

    /**
     * @param array<array-key, mixed> $body  `version`
     * @param ?\Closure(): void       $guard as for `add`
     */
    public function remove(CustomerId $customer, string $addressId, Viewer $viewer, string $actor, array $body, ?\Closure $guard = null): void
    {
        $version = PersonInput::version($body);
        $this->write('customer_address_removed', $customer, $viewer, $actor, $version, $addressId, fn (PersonBook $book): \Closure => function () use ($customer, $addressId, $book): void {
            $next = $book->without($addressId);

            if ([$next->billing, $next->shipping] !== [$book->billing, $book->shipping]) {
                $this->addresses->point($customer, $next->billing, $next->shipping);
            }
            $this->addresses->remove($customer, $addressId);
        }, guard: $guard);
    }

    /**
     * @param array<array-key, mixed> $body  `version` and `for`
     * @param ?\Closure(): void       $guard as for `add`
     *
     * @return array{id: string, version: int}
     */
    public function chooseDefault(CustomerId $customer, string $addressId, Viewer $viewer, string $actor, array $body, ?\Closure $guard = null): array
    {
        [$version, $rest] = $this->input->versioned($body);
        $roles = $this->input->roles($rest);

        return ['id' => $addressId, 'version' => $this->write('customer_address_default', $customer, $viewer, $actor, $version, $addressId, function (PersonBook $book) use ($customer, $addressId, $roles): ?\Closure {
            $next = $book->withDefault($addressId, $roles);

            return [$next->billing, $next->shipping] === [$book->billing, $book->shipping]
                ? null
                : fn () => $this->addresses->point($customer, $next->billing, $next->shipping);
        }, guard: $guard)];
    }

    /**
     * Staff share what the dialog showed (R-31-73, R-31-105, R-31-131): the names of persons, kind, company name and VAT id of
     * the customer, addresses and contact details. Without anything hidden among it nothing changes.
     *
     * @param array<array-key, mixed> $body
     */
    public function share(CustomerId $customer, string $actor, array $body): void
    {
        ['revision' => $version, 'personIds' => $persons, 'company' => $company, 'addressIds' => $ids, 'contactIds' => $contactIds] = $this->input->share($body);
        $this->logged('customer_data_shared', $actor, $customer, null, fn () => $this->underLock($customer, function () use ($customer, $actor, $version, $persons, $company, $ids, $contactIds): void {
            $before = $this->writable($customer, Viewer::Staff);
            // The revision first: a dialog that names an address which is gone meanwhile is stale, not unknown (R-31-105).
            $book = $this->addresses->book($customer);
            $this->requireVersion($before, $book, Viewer::Staff, $version);
            $now = $this->clock->now();
            $changes = [];

            foreach ($ids as $id) {
                $address = $book->find($id) ?? throw new UnknownAddress();
                $shared = $address->shared($now);

                if ($shared !== $address) {
                    $changes[] = $shared;
                }
            }
            $people = $this->sharedPeople($customer, $persons, $now);
            $next = $company ? $before->shared($now) : $before;
            $contacts = $this->sharedContacts($customer, $contactIds, $now);

            if ($next === $before && [] === $changes && [] === $people && [] === $contacts) {
                return;
            }
            $this->commit($next === $before ? $before->touched($now) : $next, $before, Viewer::Staff, function () use ($changes, $people, $contacts): void {
                foreach ($people as $person) {
                    $this->people->updatePerson($person);
                }

                foreach ($changes as $address) {
                    $this->addresses->update($address);
                }

                foreach ($contacts as $contact) {
                    $this->contacts->update($contact);
                }
            });
            $this->securityLogger->info('Customer data shared.', ['event' => 'customer_data_shared', 'result' => 'success', 'actorId' => $actor, 'customerId' => $customer->value, 'personIds' => array_column($people, 'id'), 'company' => $next !== $before, 'addressIds' => array_column($changes, 'id'), 'contactIds' => array_column($contacts, 'id')]);
        }));
    }

    /**
     * @param list<string> $ids
     *
     * @return list<Person> those with a name that was hidden
     */
    private function sharedPeople(CustomerId $customer, array $ids, \DateTimeImmutable $now): array
    {
        $changes = [];
        $persons = [] === $ids ? [] : array_column($this->people->persons($customer), null, 'id');

        foreach ($ids as $id) {
            $person = $persons[$id] ?? throw new UnknownPerson();
            $shared = $person->shared($now);

            if ($shared !== $person) {
                $changes[] = $shared;
            }
        }

        return $changes;
    }

    /**
     * @param list<string> $ids
     *
     * @return list<ContactDetail> those that were hidden
     */
    private function sharedContacts(CustomerId $customer, array $ids, \DateTimeImmutable $now): array
    {
        $changes = [];
        $contacts = [] === $ids ? [] : array_column($this->contacts->of($customer), null, 'id');

        foreach ($ids as $id) {
            $contact = $contacts[$id] ?? throw new UnknownContact();
            $shared = $contact->shared($now);

            if ($shared !== $contact) {
                $changes[] = $shared;
            }
        }

        return $changes;
    }

    /**
     * One write: an id the viewer does not see is refused, then `$plan` gets the whole book and returns the statements,
     * or null when nothing differs. The whole book, because staff and a default still reach the hidden rows; what the
     * customer's side counts is decided there (`PersonBook`).
     *
     * @param \Closure(PersonBook, \DateTimeImmutable): ?\Closure $plan
     * @param array<string, mixed>                                $details named in the security log; `$plan` may add to it
     *
     * @return int the version after the write, as the viewer counts it
     */
    private function write(string $event, CustomerId $customer, Viewer $viewer, string $actor, int $version, ?string $addressId, \Closure $plan, array &$details = [], ?\Closure $guard = null): int
    {
        $after = $version;
        $work = function () use ($event, $customer, $viewer, $actor, $version, $addressId, $plan, $guard, &$after, &$details): void {
            if ($guard instanceof \Closure) {
                $guard();
            }
            $before = $this->writable($customer, $viewer);
            $book = $this->addresses->book($customer);

            // A foreign or hidden id is unknown, whatever the revision says (R-31-61, R-31-72).
            if (null !== $addressId && !$this->seen($book, $viewer)->find($addressId) instanceof PersonAddress) {
                throw new UnknownAddress();
            }
            $this->requireVersion($before, $book, $viewer, $version);

            if (Viewer::Self === $viewer && $before->isCompany() && 1 !== \count($this->people->persons($customer))) {
                throw new Rejected(Rejection::StateConflict);
            }
            $now = $this->clock->now();
            $statements = $plan($book, $now);

            if ($statements instanceof \Closure) {
                $next = $before->touched($now);
                $this->commit($next, $before, $viewer, $statements);
                $after = $this->version($next, $this->addresses->book($customer), $viewer);
                $this->securityLogger->info('Customer address changed.', ['event' => $event, 'result' => 'success', 'actorId' => $actor, 'customerId' => $customer->value, ...(null === $addressId ? [] : ['addressId' => $addressId]), ...$details]);
            }
        };
        // Not an arrow function: that would copy `$after` and `$details`.
        $this->logged($event, $actor, $customer, $addressId, function () use ($customer, $work): void {
            $this->underLock($customer, $work);
        });

        return $after;
    }

    /**
     * A refused write is logged like one of `ManagePeople`.
     *
     * @param \Closure(): void $work
     */
    private function logged(string $event, string $actor, CustomerId $customer, ?string $addressId, \Closure $work): void
    {
        try {
            $work();
        } catch (Rejected $refusal) {
            $this->securityLogger->info('Customer change refused.', ['event' => $event, 'result' => 'failure', 'reason' => $refusal->reason->value, 'actorId' => $actor, 'customerId' => $customer->value, ...(null === $addressId ? [] : ['addressId' => $addressId])]);

            throw $refusal;
        }
    }

    /** The compare-and-set first: a lost one writes no row at all. */
    private function commit(Customer $next, Customer $before, Viewer $viewer, \Closure $statements): void
    {
        $written = $this->transaction->runWriting(function () use ($next, $before, $statements): bool {
            if (!$this->people->replace($next, $before)) {
                return false;
            }
            $statements();

            return true;
        });

        if (true !== $written) {
            $id = new CustomerId($before->id);
            $current = $this->people->find($id)?->customer;

            throw new Rejected(Rejection::VersionConflict, members: $current instanceof Customer ? ['currentVersion' => $this->version($current, $this->addresses->book($id), $viewer)] : []);
        }
    }

    private function seen(PersonBook $book, Viewer $viewer): PersonBook
    {
        return Viewer::Self === $viewer ? $book->forHolder() : $book;
    }

    private function customer(CustomerId $id, Viewer $viewer): Customer
    {
        $customer = $this->people->find($id)?->customer;

        if (!$customer instanceof Customer || (Viewer::Self === $viewer && PersonStatus::Active !== $customer->status)) {
            throw new UnknownPerson();
        }

        return $customer;
    }

    private function writable(CustomerId $id, Viewer $viewer): Customer
    {
        $customer = $this->customer($id, $viewer);

        return PersonStatus::Active === $customer->status ? $customer : throw new UnknownPerson();
    }

    private function requireVersion(Customer $customer, PersonBook $book, Viewer $viewer, int $version): void
    {
        $current = $this->version($customer, $book, $viewer);

        if ($current !== $version) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $current]);
        }
    }

    /** The revision for staff; for the customer the number over what they see (`HolderVersion`). */
    private function version(Customer $customer, PersonBook $book, Viewer $viewer): int
    {
        if (Viewer::Staff === $viewer) {
            return $customer->revision;
        }
        $seen = $book->forHolder();
        $shown = array_map(static fn (PersonAddress $address): array => [$address->id, $address->postal->values(), $address->id === $seen->billing, $address->id === $seen->shipping], $seen->addresses);

        return HolderVersion::of($shown);
    }

    /** The lock of every write on one customer, shared with `ManagePeople`. */
    private function underLock(CustomerId $customer, \Closure $work): void
    {
        $lock = $this->locks->createLock('customer-' . $customer->value);
        $lock->acquire(true);

        try {
            $work();
        } finally {
            $lock->release();
        }
    }
}
