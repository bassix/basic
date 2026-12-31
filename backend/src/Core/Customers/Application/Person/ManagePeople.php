<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Identity\Application\Area\ErasesOnReplay;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * Staff writes on customers and their persons (plan 31, 6.3, 8.2 and 25; design check of #2506, section 2).
 *
 * Locks (R-31-121): the addresses first, sorted by key (`customer-email-<key of the normalized address>`), then the customer
 * (`customer-<id>`), never the other way round; both live in the database lock store. A person has no lock: every write to
 * one counts in the revision of the customer. The unique index is the last guard of R-31-113, and its refusal is caught
 * outside the transaction, because PostgreSQL aborts the whole transaction. The security log names the event, the actor and
 * ids, never an address or a name.
 *
 * There is one erasure for the permanent deletion, the module data and the replay after a restore (R-31-129): the lines of
 * the ledger first, one for each person and one for the customer, then what every other context keeps of each person, their
 * mails, and the rows last. One person of a company can go alone (R-31-128).
 *
 * @phpstan-import-type PersonChanges from PersonInput
 */
final readonly class ManagePeople implements ErasesOnReplay
{
    public const int PERSON_LIMIT = Person::LIMIT;

    public const int BULK_LIMIT = BulkRows::LIMIT;

    public function __construct(
        private People $people,
        private CustomerContacts $contacts,
        private PersonInput $input,
        private Transaction $transaction,
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
        private AreaErasures $erasures,
        private CustomerRecordSet $records,
        private IsolatedTransaction $isolated,
        private CustomerAccess $access,
        private PersonMentions $mentions,
        private BulkRows $rows,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @param array<array-key, mixed> $body */
    public function create(string $actor, array $body): PersonRecord
    {
        $values = $this->input->forCreate($body);
        $now = $this->clock->now();
        $id = new CustomerId(Uuid::v7()->toRfc4122());
        $main = $values[PersonInput::MAIN];
        $person = null === $main ? null : $this->entered($id, $main, $now);
        $customer = Customer::created($id->value, ['kind' => $values['kind'], 'companyName' => $values['companyName'], 'vatId' => $values['vatId']], Source::Staff, $person?->id, $now);
        $details = array_map(
            static fn (array $one): ContactDetail => new ContactDetail(Uuid::v7()->toRfc4122(), $id->value, $customer->isCompany() ? null : $person?->id, $one['kind'], $one['value'], $one['label'], Source::Staff, null, $now, $now),
            $values['contacts'],
        );
        $this->logged('customer_created', $actor, $id, fn (): mixed => $this->underAddresses([$person?->email], function () use ($customer, $person, $details): void {
            if (null !== $person?->email) {
                $this->refuseHolder($person->email, null);
            }
            $insert = function () use ($customer, $person, $details): void {
                $this->people->add($customer, $person);

                foreach ($details as $detail) {
                    $this->contacts->add($detail);
                }
            };

            // Keep the address lock and the same IDs. A failed ORM transaction needs a clean manager before retry.
            for ($attempt = 1;; ++$attempt) {
                $error = $this->isolated->attempt($insert);

                if (!$error instanceof \Throwable) {
                    return;
                }

                if ($error instanceof PersonExists) {
                    $holder = null === $person?->email ? null : $this->people->holderOf($person->email);

                    throw PersonExists::refusal($holder['customer'] ?? null, $holder['trashed'] ?? false);
                }

                if (!$this->people->retryable($error)) {
                    throw $error;
                }

                if ($attempt >= 3) {
                    throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
                }
            }
        }));

        return $this->people->find($id) ?? throw new \LogicException('The created customer is missing.');
    }

    public function one(string $id): PersonRecord
    {
        return $this->people->find(new CustomerId($id)) ?? throw new UnknownPerson();
    }

    /**
     * The customer and its main person, in one transaction and one revision. A company without a person gets its first one here.
     *
     * @param array<array-key, mixed> $body
     */
    public function edit(string $actor, string $id, array $body, ?PersonId $target = null): PersonRecord
    {
        [$version, $company, $changes] = $this->input->forChange($body);
        $customerId = new CustomerId($id);
        $address = $changes[PersonInput::ADDRESS] ?? null;
        $sent = \array_key_exists(PersonInput::ADDRESS, $changes);
        $change = function (?PersonRecord $record) use ($version, $company, $changes, $address, $sent, $target): void {
            $customer = $record?->customer;

            if (!$customer instanceof Customer || PersonStatus::Trash === $customer->status) {
                throw new UnknownPerson();
            }

            if ($target instanceof PersonId) {
                $record = $this->member($customer, $target, $version);
            }
            // First of all: whoever reads an old state learns that, and not what follows from the new one.
            $this->requireVersion($customer, $version);
            $main = $record->person;

            // R-31-117: once an account was accepted its address changes only in the customer area, also when the value is the
            // same. Whoever is only invited has never been there, and nobody else could correct a typing error (R-31-116).
            if ($sent && null !== $record->accountId && 'invited' !== $record->account) {
                throw new Rejected(Rejection::Validation, violations: [['field' => PersonInput::ADDRESS, 'code' => 'has_account']]);
            }

            if (null !== $address) {
                $this->refuseHolder($address, $main?->id);
            }
            $now = $this->clock->now();
            $next = $this->companyAfter($customer, $company, $now);
            unset($changes[PersonInput::ADDRESS]);

            if (!$main instanceof Person) {
                $this->writeWithFirstPerson($customer, $next, $address, $changes, $now);

                return;
            }
            $person = $main->changedByStaff($address, $changes, $now);

            if ($sent && null === $address) {
                $person = $person->withoutAddress($now);
            }
            $this->requireReachable($person, $record->accountId);

            if ($next === $customer && $person === $main) {
                return;
            }
            $given = $person->email === $main->email ? null : function () use ($record, $person, $now): void {
                $this->people->addressGiven($person, $now);

                // The invitation went to the old address: its link ends with it, in the same transaction. No colleague's does.
                if (null !== $record->accountId) {
                    $this->access->endForPerson(new PersonId($person->id));
                }
            };
            $this->replace($next === $customer ? $customer->touched($now) : $next, $customer, $person === $main ? null : $person, $given);
        };
        $write = function (?PersonRecord $record) use ($change, $target, $customerId, &$result): void {
            $change($record);
            $result = $target instanceof PersonId ? $this->people->person($target) : $this->people->find($customerId);
        };
        // A removed address takes the lock of the address too.
        $this->logged('customer_updated', $actor, $customerId, !$sent
            ? fn () => $this->locked($customerId, $write)
            : fn () => $this->lockedWithAddresses($customerId, $write, $address));

        return $result ?? throw new UnknownPerson();
    }

    /** @param array<array-key, mixed> $body */
    public function addContactPerson(string $actor, CustomerId $id, array $body): PersonRecord
    {
        $version = PersonInput::version(['version' => $body['version'] ?? null]);
        unset($body['version']);
        $person = $this->entered($id, $this->input->person($body, true), $this->clock->now());
        $write = function (?PersonRecord $record, array $persons) use ($person, $version, &$result): void {
            if (PersonStatus::Active !== $record?->customer->status) {
                throw new UnknownPerson();
            }
            $customer = $record->customer;
            $this->requireVersion($customer, $version);

            if (!$customer->isCompany()) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (\count($persons) >= Person::LIMIT) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'persons', 'code' => 'limit']]);
            }

            if (null !== $person->email) {
                $this->refuseHolder($person->email, null);
            }
            $now = $this->clock->now();
            $this->replace($customer->touched($now), $customer, null, function () use ($record, $person, $now): void {
                // A link issued for a sole contact must not revive if the new colleague leaves again.
                if ('invited' === $record->account && $record->person instanceof Person) {
                    $this->access->endForPerson(new PersonId($record->person->id));
                }
                $this->people->addPerson($person);
                $this->people->addressGiven($person, $now);
            }, $person->email);
            $result = $this->people->person(new PersonId($person->id));
        };
        $this->logged('customer_person_added', $actor, $id, fn () => $this->lockedWithAddresses($id, $write, $person->email), ['personId' => $person->id]);

        return $result ?? throw new UnknownPerson();
    }

    public function promote(string $actor, CustomerId $id, PersonId $target, int $version): PersonRecord
    {
        $write = function (PersonRecord $record) use ($target, $version, &$result): void {
            $customer = $record->customer;

            if (PersonStatus::Active !== $customer->status) {
                throw new UnknownPerson();
            }
            $person = $this->member($customer, $target, $version)->person ?? throw new UnknownPerson();

            if ($customer->mainPersonId !== $target->value) {
                $this->replace($customer->withMain($person, $this->clock->now()), $customer);
            }
            $result = $this->people->person($target);
        };
        $this->logged('customer_main_changed', $actor, $id, fn () => $this->locked($id, $write), ['personId' => $target->value]);

        return $result ?? throw new UnknownPerson();
    }

    public function trash(string $actor, string $id, int $version): void
    {
        $this->move('customer_trashed', $actor, new CustomerId($id), $version, PersonStatus::Active);
    }

    public function restore(string $actor, string $id, int $version): void
    {
        $this->move('customer_restored', $actor, new CustomerId($id), $version, PersonStatus::Trash);
    }

    /** Permanent deletion follows the trash, as for staff accounts today (decision D4 of #2506). */
    public function delete(string $actor, string $id, int $version): void
    {
        $customerId = new CustomerId($id);
        $this->logged('customer_deleted', $actor, $customerId, fn () => $this->lockedWithAddresses($customerId, function (?PersonRecord $record, array $persons) use ($customerId, $version): void {
            $customer = $record->customer ?? throw new UnknownPerson();
            $this->requireVersion($customer, $version);

            if (PersonStatus::Trash !== $customer->status) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (!$this->erase($customerId, $persons, $version)) {
                // Somebody restored or changed the customer after the look above; the lock may have run out.
                $this->refuseChanged($this->people->find($customerId), $version);
            }
        }));
    }

    /**
     * One person of a company goes for good, with everything kept under the person; the company stays with its address book,
     * its own contact details and its other persons, and no address has the one who went as recipient (R-31-128). The person of a private customer goes only with the customer.
     */
    public function erasePerson(string $actor, string $id, string $personId, int $version): void
    {
        $customerId = new CustomerId($id);
        $goes = new PersonId($personId);
        $this->logged('customer_person_deleted', $actor, $customerId, fn () => $this->lockedWithAddresses($customerId, function (?PersonRecord $record, array $persons) use ($goes, $version): void {
            $customer = $record?->customer;

            if (!$customer instanceof Customer || PersonStatus::Active !== $customer->status || !\in_array($goes->value, array_column($persons, 'id'), true)) {
                throw new UnknownPerson();
            }
            $this->requireVersion($customer, $version);

            if (!$customer->isCompany()) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->replace($customer->touched($this->clock->now()), $customer, null, function () use ($customer, $persons, $goes): void {
                $this->recordInLedger([$goes->value], [$goes]);
                $this->records->erase($goes);
                $this->forgetPerson($customer, $persons, $goes);
            });
        }), ['personId' => $goes->value]);
    }

    /** "Delete module data": every customer goes, whatever the state; a customer that is already gone is a finished retry. */
    public function eraseRetained(string $id): void
    {
        $customerId = new CustomerId($id);
        $this->lockedWithAddresses($customerId, function (?PersonRecord $record, array $persons) use ($customerId): void {
            $this->erase($customerId, $persons, null);
        });
        $this->securityLogger->info('Customer deleted with the module data.', ['event' => 'customer_deleted', 'result' => 'success', 'actorId' => 'module_data', 'customerId' => $id]);
    }

    /**
     * The id stands in the ledger already, so nothing is written there again, and the state of the customer does not matter. A
     * line names a person or a customer, never both (R-31-118, R-31-129): a person goes, and a private customer goes with its
     * person; a customer goes with every person found. What other contexts keep under the id goes also when nobody has it any
     * more, as in the replay of the accounts (#2811). A failing provider stops no other. The rows stay then, unlike an account
     * of today: providers find their records through the row of the person, and the next replay needs it for that.
     */
    public function eraseReplayed(string $id): bool
    {
        $line = new PersonId($id);

        do {
            $done = $this->replay($line, new CustomerId($this->people->person($line)->customer->id ?? $id));
        } while (null === $done);

        return $done;
    }

    /**
     * The end of a batch of "Delete module data": the session rows of the customers it erased, in one pass. A session names
     * its customer beside the person, so a retried batch finds them without the persons, who are gone by then.
     *
     * @param list<string> $ids
     */
    public function endSessionsOfErased(array $ids): void
    {
        $this->people->endSessions(array_map(static fn (string $id): CustomerId => new CustomerId($id), $ids));
    }

    /**
     * One result per row in request order; a refused row never stops the others, an unavailable store does.
     *
     * @param 'trash'|'restore'|'delete' $action
     * @param array<array-key, mixed>    $body
     *
     * @return list<array{id: string, status: 'ok'|'skipped'|'failed', code?: string}>
     */
    public function bulk(string $actor, string $action, array $body): array
    {
        return $this->rows->run(BulkRows::of($body), function (string $id, int $version) use ($actor, $action): ?array {
            try {
                match ($action) {
                    'trash'   => $this->trash($actor, $id, $version),
                    'restore' => $this->restore($actor, $id, $version),
                    'delete'  => $this->delete($actor, $id, $version),
                };
            } catch (UnknownPerson) {
                return ['status' => 'failed', 'code' => 'not_found'];
            }

            return null;
        });
    }

    private function member(Customer $customer, PersonId $id, int $version): PersonRecord
    {
        $record = $this->people->person($id);

        if ($record?->person?->customerId !== $customer->id) {
            throw new UnknownPerson();
        }
        $this->requireVersion($customer, $version);

        if (!$customer->isCompany()) {
            throw new Rejected(Rejection::StateConflict);
        }

        return $record;
    }

    private function move(string $event, string $actor, CustomerId $id, int $version, PersonStatus $from): void
    {
        // With the addresses: a registration that renews an invitation holds one, and must not do so in the middle of the trash.
        $this->logged($event, $actor, $id, fn () => $this->lockedWithAddresses($id, function (?PersonRecord $record) use ($id, $version, $from): void {
            $customer = $record->customer ?? throw new UnknownPerson();
            $this->requireVersion($customer, $version);

            if ($from !== $customer->status) {
                throw new Rejected(Rejection::StateConflict);
            }
            $now = $this->clock->now();

            if (PersonStatus::Active !== $from) {
                $this->replace($customer->restored($now), $customer);

                return;
            }
            // R-31-103: the devices and links of every person end with their sessions, in the transaction of the trash.
            $this->replace($customer->trashed($now), $customer, null, fn () => $this->access->endForCustomer($id));
        }));
    }

    /** @param array{email: ?string, firstName: ?string, lastName: ?string, function?: ?string, locale: string} $values */
    private function entered(CustomerId $customer, array $values, \DateTimeImmutable $now): Person
    {
        return Person::enteredByStaff(Uuid::v7()->toRfc4122(), $customer->value, $values[PersonInput::ADDRESS], $values['firstName'], $values['lastName'], $values['locale'], $now, $values['function'] ?? null);
    }

    /** R-31-113: an account needs an address, and nobody is without both address and last name. */
    private function requireReachable(Person $person, ?string $accountId): void
    {
        if (null !== $person->email) {
            return;
        }

        if (null !== $accountId) {
            throw new Rejected(Rejection::Validation, violations: [['field' => PersonInput::ADDRESS, 'code' => 'required']]);
        }

        if (null === $person->lastName) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'lastName', 'code' => 'required']]);
        }
    }

    /**
     * R-31-133: a company becomes private only with exactly one person, so nobody is left without a customer.
     *
     * @param array{kind?: CustomerKind, companyName?: ?string, vatId?: ?string} $changes
     */
    private function companyAfter(Customer $customer, array $changes, \DateTimeImmutable $now): Customer
    {
        if ([] === $changes) {
            return $customer;
        }
        $company = PersonInput::company($customer->company(), $changes);

        if ($customer->isCompany() && CustomerKind::Person === $company['kind'] && 1 !== \count($this->people->persons(new CustomerId($customer->id)))) {
            throw new Rejected(Rejection::StateConflict);
        }

        return $customer->changedByStaff($company, $now);
    }

    /** @param PersonChanges $changes without the address */
    private function writeWithFirstPerson(Customer $customer, Customer $next, ?string $address, array $changes, \DateTimeImmutable $now): void
    {
        $add = null;

        if (null !== $address || [] !== $changes) {
            $values = $this->input->person([PersonInput::ADDRESS => $address] + $changes, true);
            $person = $this->entered(new CustomerId($customer->id), $values, $now);
            $add = function () use ($person, $now): void {
                $this->people->addPerson($person);
                $this->people->addressGiven($person, $now);
            };
        }

        if ($next !== $customer || $add instanceof \Closure) {
            $this->replace($next === $customer ? $customer->touched($now) : $next, $customer, null, $add, $address);
        }
    }

    /**
     * The lines of the ledger and everything of the customer, or nothing of it. With a revision the deletion is a compare and
     * delete: the customer must still be in the trash at this revision inside the transaction, before the ledger gets
     * a line. False when it is not; nothing is written then. Without a revision ("Delete module data") the customer
     * goes whatever the state, and the sessions end once per batch.
     *
     * @param list<Person> $persons
     */
    private function erase(CustomerId $id, array $persons, ?int $revision): bool
    {
        return $this->transaction->runWriting(function () use ($id, $persons, $revision): bool {
            if (null !== $revision && !$this->people->holdTrashed($id, $revision)) {
                return false;
            }
            $gone = $this->ids($persons);
            $this->recordInLedger([...array_column($persons, 'id'), $id->value], $gone);

            foreach ($gone as $person) {
                $this->records->erase($person);
            }
            $this->forget($id, $gone, null !== $revision);

            return true;
        });
    }

    /**
     * Before anything goes: a permanent deletion names who goes, and behind them what a backup could bring back without them
     * (`LedgerIds`). The replay never comes here, it reads the ledger and writes no line.
     *
     * @param list<string>   $lines
     * @param list<PersonId> $gone
     */
    private function recordInLedger(array $lines, array $gone): void
    {
        foreach ([...$lines, ...array_merge(...array_map($this->records->ledgerIds(...), $gone))] as $line) {
            $this->erasures->record($line);
        }
    }

    /**
     * One line of the ledger, with the customer that was read for it. Whether a person goes alone is decided under the locks:
     * a private customer can have become a company with colleagues meanwhile.
     *
     * @param PersonId $line the id of the ledger: a person, a customer, or somebody who is gone already
     *
     * @return ?bool whether somebody had the id; null when the person is not of this customer any more
     */
    private function replay(PersonId $line, CustomerId $of): ?bool
    {
        $event = 'customer_deleted';
        $ids = ['customerId' => $of->value];
        $failures = [];
        $found = false;
        $this->lockedWithAddresses($of, function (?PersonRecord $record, array $persons) use ($line, $of, &$event, &$ids, &$failures, &$found): void {
            $person = \in_array($line->value, array_column($persons, 'id'), true);

            if (!$person && $line->value !== $of->value) {
                $found = null;

                return;
            }
            $customer = $record?->customer;
            $colleaguesStay = $person && $customer instanceof Customer && $customer->isCompany();
            $goes = $colleaguesStay ? [$line] : [...$this->ids(array_values(array_filter($persons, static fn (Person $one): bool => $one->id !== $line->value))), $line];

            foreach ($goes as $one) {
                $failures += $this->records->eraseEach($one, $this->isolated);
            }

            if ($colleaguesStay) {
                [$event, $ids] = ['customer_person_deleted', $ids + ['personId' => $line->value]];
            }

            if ([] !== $failures) {
                return;
            }

            if ($colleaguesStay) {
                // The revision rises as in the deletion, so a staff change that read the customer with this person is refused.
                $this->replace($customer->touched($this->clock->now()), $customer, null, fn () => $this->forgetPerson($customer, $persons, $line));
            } else {
                // The sessions too, as in the replay of the accounts: a backup can bring one back alone.
                $this->forget($of, $goes, true);
            }
            $found = $record instanceof PersonRecord;
        });

        foreach ($failures as $provider => $failure) {
            $this->securityLogger->error('Customer records not erased by the replay.', ['event' => $event, 'result' => 'failure', 'actorId' => 'restore', ...$ids, 'provider' => $provider, 'error' => $failure::class]);
        }

        if ([] !== $failures) {
            throw new \RuntimeException('Records of an erased customer are left.');
        }

        if (true === $found) {
            $this->securityLogger->info('Customer erasure replayed.', ['event' => $event, 'result' => 'success', 'actorId' => 'restore', ...$ids]);
        }

        return $found;
    }

    /**
     * What the customers keep themselves. The mails go first: `People::erase` asks who still has a reason to know the addresses.
     *
     * @param list<PersonId> $persons
     */
    private function forget(CustomerId $id, array $persons, bool $sessions): void
    {
        $this->transaction->runWriting(function () use ($id, $persons, $sessions): void {
            foreach ($persons as $person) {
                $this->erasures->forgetMails($person->value);
            }
            $this->people->erase($id);

            if ($sessions) {
                $this->people->endSessions([...$persons, $id]);
            }
        });
    }

    /** @param list<Person> $persons everybody of the company, the one who goes among them */
    private function forgetPerson(Customer $company, array $persons, PersonId $id): void
    {
        foreach ($persons as $person) {
            if ($person->id === $id->value) {
                $this->mentions->clear($company, $persons, $person, $this->clock->now());
            }
        }
        $this->erasures->forgetMails($id->value);
        $this->people->erasePerson($id);
        $this->people->endSessions([$id]);
    }

    /**
     * @param list<Person> $persons
     *
     * @return list<PersonId>
     */
    private function ids(array $persons): array
    {
        return array_map(static fn (Person $person): PersonId => new PersonId($person->id), $persons);
    }

    /** What a deletion answers when its compare inside the transaction failed. */
    private function refuseChanged(?PersonRecord $now, int $version): never
    {
        if (!$now instanceof PersonRecord) {
            throw new UnknownPerson();
        }
        $this->requireVersion($now->customer, $version);

        throw new Rejected(Rejection::StateConflict);
    }

    /**
     * The compare-and-set of one write in its own transaction. A lost one is refused after the transaction: a throw inside
     * would close the entity manager for the rows that follow in a bulk request.
     *
     * @param ?Person           $person  a changed person of the customer
     * @param ?\Closure(): void $with    what else happens in that transaction, after the compare and set
     * @param ?string           $address the one a new person gets, for the refusal of the unique index
     */
    private function replace(Customer $next, Customer $before, ?Person $person = null, ?\Closure $with = null, ?string $address = null): void
    {
        $write = function () use ($next, $before, $person, $with): bool {
            if (!$this->people->replace($next, $before, $person)) {
                return false;
            }
            $with?->__invoke();

            return true;
        };

        if (true !== $this->writing($person->email ?? $address, $write)) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $this->people->find(new CustomerId($before->id))?->customer->revision]);
        }
    }

    /** The owning transaction of one write; a refusal of the unique index surfaces as the conflict of R-31-113. */
    private function writing(?string $email, \Closure $write): mixed
    {
        try {
            return $this->transaction->runWriting($write);
        } catch (PersonExists) {
            $holder = null === $email ? null : $this->people->holderOf($email);

            throw PersonExists::refusal($holder['customer'] ?? null, $holder['trashed'] ?? false);
        }
    }

    private function refuseHolder(string $email, ?string $own): void
    {
        $legacy = $this->people->legacyOwner($email);

        if (null !== $legacy) {
            throw PersonExists::legacy($legacy);
        }
        $holder = $this->people->holderOf($email);

        if (null !== $holder && $holder['person']->value !== $own) {
            throw PersonExists::refusal($holder['customer'], $holder['trashed']);
        }
    }

    private function requireVersion(Customer $customer, int $version): void
    {
        if ($customer->revision !== $version) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $customer->revision]);
        }
    }

    /** @param \Closure(PersonRecord): void $work */
    private function locked(CustomerId $id, \Closure $work): void
    {
        $this->underLock('customer-' . $id->value, function () use ($id, $work): void {
            $work($this->people->find($id) ?? throw new UnknownPerson());
        });
    }

    /**
     * For the trash, an erasure and a new address: the addresses of every person first and then the customer, because what an
     * address asks for belongs to it too. A registration for one of them must not renew an invitation while the customer
     * leaves. A customer whose addresses change in between is read again.
     *
     * @param \Closure(?PersonRecord, list<Person>): void $work the customer under every lock with all its persons; null when there is none any more
     * @param ?string                                     $next the address a person is about to get
     */
    private function lockedWithAddresses(CustomerId $id, \Closure $work, ?string $next = null): void
    {
        do {
            $addresses = array_column($this->people->persons($id), PersonInput::ADDRESS);
            $attempt = fn (): bool => true === $this->underLock('customer-' . $id->value, function () use ($id, $addresses, $work): bool {
                $record = $this->people->find($id);
                $persons = $this->people->persons($id);

                if (array_column($persons, PersonInput::ADDRESS) !== $addresses) {
                    return false;
                }
                $work($record, $persons);

                return true;
            });
        } while (true !== $this->underAddresses([...$addresses, $next], $attempt));
    }

    /**
     * Always in the order of their keys, or two customers who take over each other's address would wait for one another.
     *
     * @param array<?string> $emails
     */
    private function underAddresses(array $emails, \Closure $work): mixed
    {
        $keys = array_unique(array_map(fn (string $email): string => 'customer-email-' . $this->keys->emailKey($email), array_filter($emails, is_string(...))));
        rsort($keys);

        foreach ($keys as $key) {
            $work = fn (): mixed => $this->underLock($key, $work);
        }

        return $work();
    }

    private function underLock(string $key, \Closure $work): mixed
    {
        $lock = $this->locks->createLock($key);
        $lock->acquire(true);

        try {
            return $work();
        } finally {
            $lock->release();
        }
    }

    /**
     * @param \Closure(): void      $work
     * @param array<string, string> $more ids beside the customer's
     */
    private function logged(string $event, string $actor, CustomerId $id, \Closure $work, array $more = []): void
    {
        $ids = ['actorId' => $actor, 'customerId' => $id->value, ...$more];

        try {
            $work();
        } catch (Rejected $refusal) {
            $context = ['event' => $event, 'result' => 'failure', 'reason' => $refusal->reason->value, ...$ids];
            $cause = $refusal->getPrevious();

            if ($cause instanceof \Throwable) {
                // A failing store or ledger is a line for the operator. Only the class of the cause: its message may quote a value.
                $this->securityLogger->error('Customer change failed.', $context + ['cause' => $cause::class]);
            } else {
                $this->securityLogger->info('Customer change refused.', $context);
            }

            throw $refusal;
        }
        $this->securityLogger->info('Customer changed.', ['event' => $event, 'result' => 'success', ...$ids]);
    }
}
