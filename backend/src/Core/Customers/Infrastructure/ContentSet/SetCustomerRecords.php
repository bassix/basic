<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\ContentSet;

use App\Core\Customers\Application\Person\AddressInput;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\CustomerRecordSet;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Application\Person\SetAccounts;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonAddress;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalPersonAddresses;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\SetContext;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

/**
 * The customers of a content set as records (issue 2868): each entry of the file becomes the objects of the domain and
 * goes through the stores, in the order of the real steps. A customer is created, its persons get their accounts from
 * the customer area, and only then it moves to the trash, as it would with staff.
 *
 * A customer of the set that is there already stays as it is: staff may have changed it. `remove()` takes a customer
 * with everything that every context keeps for its persons, like the permanent deletion of the administration, with one
 * difference: a registration that has the address of a person stays. The set did not bring it with the customer; its own
 * registrations go by their ids.
 *
 * @phpstan-import-type Row from SetCustomers
 * @phpstan-import-type Somebody from SetCustomers
 * @phpstan-import-type Contact from SetCustomers
 * @phpstan-import-type Place from SetCustomers
 * @phpstan-import-type Account from SetCustomers
 * @phpstan-import-type SignUp from SetCustomers
 * @phpstan-import-type Account from SetAccounts as StoredAccount
 */
final readonly class SetCustomerRecords
{
    public const string INVITATION = 'account-invitation';

    /** The subject of the invitation in the language of the person, as the mail itself would have it. */
    private const array SUBJECTS = [
        'en' => 'Your invitation to the customer account',
        'de' => 'Ihre Einladung zum Kundenkonto',
        'pl' => 'Zaproszenie do konta klienta',
        'fr' => 'Votre invitation au compte client',
        'es' => 'Su invitación a la cuenta de cliente',
        'nl' => 'Uw uitnodiging voor het klantaccount',
        'it' => 'Il Suo invito all’account cliente',
    ];

    private DbalPersonAddresses $book;

    public function __construct(
        private Connection $db,
        private People $people,
        private CustomerContacts $contacts,
        private AddressInput $postal,
        private ?SetAccounts $accounts,
        private ?CustomerRecordSet $records,
    ) {
        $this->book = new DbalPersonAddresses($db);
    }

    /**
     * What the file can be asked without a look at the records that are there: every address is a postal address of its
     * country, by the rules of the address book.
     */
    public function check(SetCustomers $set, SetContext $ctx): void
    {
        foreach ($set->customers as $row) {
            $this->addresses($row, $ctx->uuid('customer', $row['id']), $ctx);
        }
    }

    /**
     * Before a load writes: whether the records that are there leave room for the set. No address of a person belongs to a
     * customer outside the set, and no registration meets one that is there.
     *
     * With `--overwrite` everything of the set goes first: the customers and registrations of the file, and those an earlier
     * load left under a key the file no longer has. So every address that one of them holds is free, also the one that staff
     * moved from one customer of the set to another. Without it what is there stays as it is and is not written again, so
     * only the rows that are missing take something.
     *
     * An address that nobody of the set holds yet is not taken from somebody who registered with it: a registration of
     * another set, or one a visitor made (review of issue 2868). Where a customer of the set holds the address already,
     * such a registration came later and stays beside it.
     *
     * @param list<string> $customers     ids of customers the set owns by the receipts of its earlier loads
     * @param list<string> $registrations ids of registrations the set owns by the receipts of its earlier loads
     */
    public function preflight(SetCustomers $set, SetContext $ctx, array $customers = [], array $registrations = []): void
    {
        // Only the customer area can say who registered with an address, so without it no address is taken.
        $asks = [] !== $set->registrations || array_any($set->customers, static fn (array $row): bool => array_any($row['persons'], static fn (array $person): bool => null !== $person[PersonInput::ADDRESS]));
        $accounts = $this->accounts;

        if (!$asks) {
            return;
        }

        if (!$accounts instanceof SetAccounts) {
            throw new \LogicException('Missing account writer.');
        }
        $registrations = [...$registrations, ...array_map(static fn (array $row): string => $ctx->uuid('customer-registration', $row['id']), $set->registrations)];
        // Whose address is free: with overwrite everybody of the set, who goes before the load writes.
        $goes = $ctx->replace ? array_fill_keys([...$customers, ...array_map(static fn (array $row): string => $ctx->uuid('customer', $row['id']), $set->customers)], true) : [];

        foreach ($set->customers as $row) {
            if (!$ctx->replace && $this->people->find(new CustomerId($ctx->uuid('customer', $row['id']))) instanceof PersonRecord) {
                continue;
            }

            foreach ($row['persons'] as $position => $person) {
                $address = $person[PersonInput::ADDRESS];

                if (null === $address) {
                    continue;
                }

                if (null !== $this->people->legacyOwner($address)) {
                    throw new \InvalidArgumentException('Invalid customers.json: the address belongs to an existing customer account.');
                }
                $holder = $this->people->holderOf($address);

                if (null !== $holder && !isset($goes[$holder['customer']->value])) {
                    throw new \InvalidArgumentException('Invalid ' . SetCustomers::FILE . ': customer "' . $row['id'] . '", persons[' . $position . '].email is the address of a customer that is not of this set.');
                }

                if (null === $holder && $accounts->registeredElsewhere($address, $registrations)) {
                    throw new \InvalidArgumentException('Invalid ' . SetCustomers::FILE . ': customer "' . $row['id'] . '", persons[' . $position . '].email is the address of a registration that is not of this set.');
                }
            }
        }

        foreach ($set->registrations as $row) {
            $address = $row[PersonInput::ADDRESS];
            $id = $ctx->uuid('customer-registration', $row['id']);

            // Without overwrite a registration of the set that is there is not written again: the address is registered, and by nobody else.
            if (!$ctx->replace && !$accounts->registeredElsewhere($address, [$id]) && $accounts->registeredElsewhere($address, [])) {
                continue;
            }
            $holder = $this->people->holderOf($address);

            if (null !== $this->people->legacyOwner($address) || (null !== $holder && !isset($goes[$holder['customer']->value])) || $accounts->registeredElsewhere($address, $ctx->replace ? $registrations : [$id])) {
                throw new \InvalidArgumentException('Invalid ' . SetCustomers::FILE . ': registration "' . $row['id'] . '", email is the address of a customer or of a registration that is not of this set.');
            }
        }
    }

    /**
     * What the set owns, and the mails its invitations are known by, without a write.
     *
     * @param \Closure(string): void                                                              $customer
     * @param \Closure(string): void                                                              $registration
     * @param \Closure(string, string, string, string, string, \DateTimeImmutable, string=): void $delivery
     */
    public function report(SetCustomers $set, SetContext $ctx, \Closure $customer, \Closure $registration, \Closure $delivery): void
    {
        foreach ($set->customers as $row) {
            $customer($ctx->uuid('customer', $row['id']));

            foreach ($row['persons'] as $person) {
                $account = $person['account'];
                $address = $person[PersonInput::ADDRESS];

                if (null !== $account && null !== $address && $this->unaccepted($account)) {
                    $key = $row['id'] . ':' . $person['id'];
                    $delivery(self::INVITATION, $ctx->uuid('customer-invitation', $key), $address, self::SUBJECTS[$person['locale']] ?? self::SUBJECTS['en'], $account['mail'], self::at($ctx->now, $account['daysAgo'], $row['id']), 'customer');
                }
            }
        }

        foreach ($set->registrations as $row) {
            $registration($ctx->uuid('customer-registration', $row['id']));
        }
    }

    /**
     * Whether one of these customers is there, or somebody has one of these addresses: the QA volume refuses then.
     *
     * @param list<string> $ids
     * @param list<string> $addresses
     */
    public function collides(array $ids, array $addresses): bool
    {
        foreach (['SELECT COUNT(*) FROM customer WHERE id IN (?)' => $ids, 'SELECT COUNT(*) FROM customer_person WHERE email IN (?)' => $addresses, "SELECT COUNT(*) FROM app_user WHERE CONCAT('', profiles) LIKE '%\"ROLE_CUSTOMER\"%' AND email IN (?)" => $addresses] as $query => $values) {
            foreach (array_chunk($values, 500) as $chunk) {
                if (0 < (int) $this->db->fetchOne($query, [$chunk], [ArrayParameterType::STRING])) {
                    return true;
                }
            }
        }

        return false;
    }

    /** An overwrite rebuilds the same owners. Keep their numbers and correction history in the same transaction. */
    public function replace(SetCustomers $set, SetContext $ctx, \Closure $remove): void
    {
        $this->db->transactional(function () use ($set, $ctx, $remove): void {
            $ids = array_map(static fn (array $row): string => $ctx->uuid('customer', $row['id']), $set->customers);
            $numbers = $changes = [];

            foreach (array_chunk($ids, 500) as $chunk) {
                $numbers += $this->db->fetchAllKeyValue("SELECT owner_id, issued FROM customer_number WHERE origin = 'record' AND owner_id IN (?)", [$chunk], [ArrayParameterType::STRING]);
                array_push($changes, ...$this->db->fetchAllAssociative("SELECT * FROM customer_number_change WHERE origin = 'record' AND owner_id IN (?)", [$chunk], [ArrayParameterType::STRING]));
            }
            $remove();
            $this->load($set->customers, $set->registrations, $ctx);

            foreach ($numbers as $id => $issued) {
                // Discard only the temporary assignment made by the insert trigger in this transaction.
                $this->db->executeStatement("DELETE FROM customer_number WHERE origin = 'record' AND owner_id = ?", [$id], [ParameterType::STRING]);

                if (1 !== $this->db->executeStatement("UPDATE customer_number SET origin = 'record', owner_id = ? WHERE issued = ? AND origin IS NULL", [$id, $issued], [ParameterType::STRING, ParameterType::STRING])) {
                    throw new \LogicException('The number of a customer changed during replacement.');
                }
            }

            foreach ($changes as $change) {
                $this->db->insert('customer_number_change', $change, array_fill(0, 6, ParameterType::STRING));
            }
        });
    }

    /**
     * @param list<Row>    $customers
     * @param list<SignUp> $registrations
     */
    public function load(array $customers, array $registrations, SetContext $ctx): void
    {
        foreach ($customers as $row) {
            $id = new CustomerId($ctx->uuid('customer', $row['id']));

            if (!$this->people->find($id) instanceof PersonRecord) {
                // One customer is whole or not there: after a failure the next load makes it again.
                $this->db->transactional(fn () => $this->customer($row, $id, $ctx));
            }
        }

        foreach ($registrations as $row) {
            $this->accounts?->register([
                'id'        => $ctx->uuid('customer-registration', $row['id']),
                'address'   => $row[PersonInput::ADDRESS],
                'firstName' => $row['firstName'],
                'lastName'  => $row['lastName'],
                'locale'    => $row['locale'],
                'state'     => $row['state'],
                'at'        => self::at($ctx->now, $row['daysAgo'], $row['id']),
            ]);
        }
    }

    /**
     * @param list<string> $customers     ids, also of customers that are gone
     * @param list<string> $registrations ids
     */
    public function remove(array $customers, array $registrations): void
    {
        foreach ($customers as $value) {
            $id = new CustomerId($value);

            if (!$this->people->find($id) instanceof PersonRecord) {
                continue;
            }
            $records = $this->records ?? throw new \LogicException('Missing customer records.');
            $accounts = $this->accounts ?? throw new \LogicException('Missing account writer.');

            foreach ($this->people->persons($id) as $person) {
                // A registration with the address of the person is not the set's: somebody else made it, or it goes below by its id.
                $records->eraseExcept(new PersonId($person->id), $accounts->keeps(...));
            }
            $this->people->erase($id);
            $this->people->endSessions([$id]);
        }

        foreach ($registrations as $id) {
            $this->accounts?->unregister($id);
        }
    }

    /** Never after the load, and one hour for everything of an entry, so the order of its days stays. */
    public static function at(\DateTimeImmutable $now, int $days, string $key): \DateTimeImmutable
    {
        return $now->setTimestamp($now->getTimestamp() - 86400 * $days - crc32($key) % 36000);
    }

    /** @param Row $row */
    private function customer(array $row, CustomerId $id, SetContext $ctx): void
    {
        $created = self::at($ctx->now, $row['daysAgo'], $row['id']);
        $private = CustomerKind::Person->value === $row['kind'];
        $source = Source::from($private ? $row['persons'][0]['entered'] : $row['entered']);
        $customer = new Customer($id->value, CustomerKind::from($row['kind']), $row['companyName'], $row['vatId'], $source, $row['shared'] ? $created : null, null, PersonStatus::Active, null, 1, $created, $created);
        $persons = [];

        foreach ($row['persons'] as $person) {
            $persons[] = $this->person($person, $row, $id->value, $ctx, $created);
        }
        $this->people->add($customer, $persons[0] ?? null);

        foreach (\array_slice($persons, 1) as $further) {
            $this->people->addPerson($further);
        }
        $number = 0;

        foreach ($row['contacts'] as $contact) {
            $this->contact($contact, $row['id'], $id->value, null, ++$number, $ctx, $created);
        }

        foreach ($row['persons'] as $position => $person) {
            foreach ($person['contacts'] as $contact) {
                $this->contact($contact, $row['id'], $id->value, $persons[$position]->id, ++$number, $ctx, $created);
            }
        }
        $book = $this->addresses($row, $id->value, $ctx);

        foreach ($book->addresses as $address) {
            $this->book->add($address);
        }
        $this->book->point($id, $book->billing, $book->shipping);

        foreach ($row['persons'] as $position => $person) {
            if (null !== $person['account']) {
                ($this->accounts ?? throw new \LogicException('Missing account writer.'))->open(new PersonId($persons[$position]->id), $this->account($person['account'], $row['id'], $person['id'], $ctx));
            }
        }

        if (null === $row['trashedDaysAgo']) {
            return;
        }
        // The accounts raised the revision, so the row is read again for the compare of the trash.
        $current = $this->people->find($id);

        if (!$current instanceof PersonRecord || !$this->people->replace($current->customer->trashed(self::at($ctx->now, $row['trashedDaysAgo'], $row['id'])), $current->customer)) {
            throw new \LogicException('The customer of the set changed while it was loaded.');
        }
    }

    /**
     * @param Somebody $person
     * @param Row      $row
     */
    private function person(array $person, array $row, string $customerId, SetContext $ctx, \DateTimeImmutable $created): Person
    {
        $account = $person['account'];
        $named = null !== $person['firstName'] || null !== $person['lastName'];
        // The mailbox is proven by the acceptance of an invitation or by the confirmation of a registration.
        $verified = null === $account || $this->unaccepted($account) ? null : self::at($ctx->now, $account['acceptedDaysAgo'] ?? $account['daysAgo'], $row['id']);

        return new Person(
            $ctx->uuid('customer-person', $row['id'] . ':' . $person['id']),
            $customerId,
            $person[PersonInput::ADDRESS],
            $person['firstName'],
            $person['lastName'],
            $person['locale'],
            Source::from($person['entered']),
            $person['shared'] && $named ? $created : null,
            $verified,
            $created,
            $created,
            function: $person['function'],
        );
    }

    /** @param Contact $contact */
    private function contact(array $contact, string $key, string $customerId, ?string $personId, int $number, SetContext $ctx, \DateTimeImmutable $created): void
    {
        // The oldest of a kind comes first (R-31-119), so the order of the file is the order of creation.
        $at = $created->modify('+' . $number . ' seconds');
        $this->contacts->add(new ContactDetail($ctx->uuid('customer-contact', $key . ':' . $number), $customerId, $personId, ContactKind::from($contact['kind']), $contact['value'], $contact['label'], Source::from($contact['entered']), $contact['shared'] ? $at : null, $at, $at));
    }

    /**
     * The address book of the entry, through the rules of the address form; a refusal names the address and its field.
     *
     * @param Row $row
     */
    private function addresses(array $row, string $customerId, SetContext $ctx): PersonBook
    {
        $created = self::at($ctx->now, $row['daysAgo'], $row['id']);
        $addresses = [];
        $defaults = [PersonBook::BILLING => null, PersonBook::SHIPPING => null];

        foreach ($row['addresses'] as $position => $place) {
            try {
                $postal = $this->postal->postal($place['postal']);
            } catch (Rejected $refused) {
                $violation = $refused->violations[0] ?? [];

                throw new \InvalidArgumentException('Invalid ' . SetCustomers::FILE . ': customer "' . $row['id'] . '", addresses[' . $position . '].' . ($violation['field'] ?? 'street') . ' (' . ($violation['code'] ?? 'invalid') . ').', 0, $refused);
            }
            $at = $created->modify('+' . $position . ' seconds');
            $id = $ctx->uuid('customer-address', $row['id'] . ':' . $place['id']);
            $addresses[] = new PersonAddress($id, $customerId, Source::from($place['entered']), $place['shared'] ? $at : null, $postal, $at, $at);

            foreach ($place['defaultFor'] as $role) {
                $defaults[$role] = $id;
            }
        }

        return new PersonBook($addresses, $defaults[PersonBook::BILLING], $defaults[PersonBook::SHIPPING]);
    }

    /**
     * @param Account $account
     *
     * @return StoredAccount
     */
    private function account(array $account, string $key, string $person, SetContext $ctx): array
    {
        $at = static fn (?int $days): ?\DateTimeImmutable => null === $days ? null : self::at($ctx->now, $days, $key);

        return [
            'state'       => $account['state'],
            'from'        => $account['from'],
            'at'          => self::at($ctx->now, $account['daysAgo'], $key),
            'acceptedAt'  => $at($account['acceptedDaysAgo']),
            'lastLoginAt' => $at($account['lastLoginDaysAgo']),
            'invitation'  => $this->unaccepted($account) ? $ctx->uuid('customer-invitation', $key . ':' . $person) : null,
        ];
    }

    /** @param Account $account */
    private function unaccepted(array $account): bool
    {
        return 'invited' === $account['state'] || 'invited' === $account['from'];
    }
}
