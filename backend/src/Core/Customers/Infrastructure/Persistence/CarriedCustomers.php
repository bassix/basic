<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonMentions;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Infrastructure\Persistence\Person\CustomerRules;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ChecksRecords;
use App\Core\Shared\Application\Records\ErasedPersons;
use App\Core\Shared\Application\Records\ForgetsPersons;
use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\RecordHints;
use App\Core\Shared\Application\Records\RecordLosses;
use App\Core\Shared\Application\Records\RecordNames;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AsTaggedItem;

/**
 * Customers of today become private customers with one person and their address book, without account and password: they register
 * again with the same address (R-31-52). The person keeps the id of today, because the erasure log, comments and mails name it; the
 * customer gets the one derived from it (R-31-118). Whom staff invited arrives as invited, with the date of the invitation; the old
 * link is dead. Somebody whose account was deactivated or in the trash arrives in the trash and cannot register again. A sign-up
 * that was never confirmed stays behind in every state: that address may simply register again.
 *
 * Who is a customer already (plan 31, 25) keeps persons, contact details and accounts as they are, with the password and the state.
 *
 * In a file of v3.9 one row was the customer and the person at once: `earlierCustomer` makes the rows of today of it.
 *
 * @phpstan-type Row array<string, mixed>
 * @phpstan-type Move array{customers: array<string, Row>, people: array<string, Row>, owners: array<string, string>, accounts: list<Row>, other: array<string, array{name: ?string, locale: ?string}>, blocked: array<string, true>, trashed: array<string, true>}
 */
#[AsTaggedItem(priority: 60)]
final readonly class CarriedCustomers implements CarriedRecords, RecordLosses, RecordHints, ForgetsPersons, ChecksRecords
{
    public const string INVITED = 'Invited customers whose link no longer works; send the invitation again';
    public const string OTHER_NAME = 'Name and language of an account whose address already belonged to a customer; the customer kept their own';
    public const string OTHER_DEFAULT = 'Default address of an account whose customer already had one; the customer kept their own, the address is in the address book';
    public const string BLOCKED = 'Customers who arrive in the trash, because their old account was blocked';
    public const string TRASHED = 'Customers who arrive in the trash although their old account was active, because the customer with the same address was in the trash';
    public const string LOCKED = 'Persons of a company who arrive with a deactivated account, because their old account was blocked; the company and its other persons stay as they are';
    public const string KEPT = 'Persons of a company whose old account was blocked, but who have an account of the customer area; that one stays as it is, so check whether they may still sign in';
    public const string PRIVATE_ADDRESSES = 'Companies that got the addresses of an old account of one of their persons; nobody of the company sees them before you share them, and none is a default';
    private const string CUSTOMER = 'ROLE_CUSTOMER';
    private const string ACCOUNT = 'customer_account';

    /** The row of a customer in a file of v3.9. */
    private const array FORMER = ['id', ContactKind::Email->value, 'first_name', 'last_name', 'phone', 'locale', 'profile_source', 'shared_at', 'verified_at', 'trashed_at', 'status', 'revision', 'created_at', 'updated_at'];

    /** The columns of a person, filled from the old account; `person` is somebody with the same address who is already one. */
    private const string ACCOUNTS = "SELECT id, email, NULL AS first_name, display_name AS last_name, locale, 'customer' AS profile_source, NULL AS shared_at, NULL AS verified_at, created_at, created_at AS updated_at, profiles, status AS account_status, prior_status, deactivated_from, password_hash, registered_at, (SELECT MAX(i.created_at) FROM invitation i WHERE i.user_id = app_user.id AND i.purpose = 'invite') AS invited_at, (SELECT p.id FROM customer_person p WHERE p.email = app_user.email) AS person FROM app_user WHERE CONCAT('', profiles) LIKE ? ORDER BY id";

    public function __construct(private Connection $db, private Clock $clock, private CustomerRegistrationMode $registration, private People $people, private PersonMentions $mentions)
    {
    }

    public function tables(): array
    {
        return [
            new RecordTable('Customers', 'customer', 'id kind company_name:nfc vat_id source shared_at:time trashed_at:time status revision:int created_at:time updated_at:time', source: fn (): array => array_values($this->move()['customers']), adapt: $this->customer(...), differs: 'confirmed and invited customers of the table app_user become private customers', earlier: $this->earlierCustomer(...)),
            new RecordTable('Customers', 'customer_person', 'id customer_id email:single first_name:nfc last_name:nfc job_function locale profile_source shared_at:time verified_at:time held_since:time created_at:time updated_at:time', source: fn (): array => array_values($this->move()['people']), adapt: $this->person(...), differs: 'each of them with one person', since: ['job_function' => null]),
            new RecordTable('Customers', 'customer_contact', 'id customer_id person_id kind value label:nfc source shared_at:time created_at:time updated_at:time'),
            new RecordTable('Customers', 'customer_address', 'id customer_id source shared_at:time created_at:time updated_at:time postal:json', source: $this->addresses(...), adapt: $this->address(...), differs: 'the addresses of legacy_customer_address come along with their customer'),
            new RecordTable('Customers', self::ACCOUNT, 'id person_id password_hash status deactivated_from security_version:int version:int invited_at:time confirmed_at:time last_login_at:time created_at:time', source: $this->invited(...), adapt: $this->invite(...), differs: 'accounts of the customer area come along with their password; customers whom staff invited come from the table app_user, the others there register again', earlier: $this->earlierAccount(...)),
            new RecordTable('References', 'reference:customer', 'id account person billing shipping name locale blocked:bool trashed:bool hidden:json', source: $this->links(...), adapt: $this->link(...), since: ['person' => null, 'blocked' => false, 'trashed' => false, 'hidden' => null], helper: true),
            new RecordTable('References', 'reference:counter', 'last_value:int', source: fn (): array => $this->db->fetchAllAssociative('SELECT last_value FROM customer_number_counter WHERE singleton = 1'), adapt: $this->counter(...), helper: true, requiresEmpty: ['customer_number', 'customer_number_change']),
            new RecordTable('References', 'reference:number', 'issued owner_id', source: fn (): iterable => $this->numbers(false), adapt: $this->number(...), helper: true),
            new RecordTable('References', 'reference:correction', 'previous_number next_number owner_id actor_id changed_at:time', source: fn (): iterable => $this->numbers(true), adapt: $this->correction(...), helper: true),
            new RecordTable('References', 'reference:absent', 'id kind', source: $this->absent(...), adapt: $this->leave(...), helper: true),
        ];
    }

    public function losses(): array
    {
        $unconfirmed = \count(array_filter($this->accounts(), fn (array $row): bool => 'pending' === $this->state($row) && null !== $row['registered_at']));

        $owners = $this->move()['owners'];
        $lonely = \count(array_filter($this->db->fetchFirstColumn('SELECT user_id FROM legacy_customer_address'), static fn (mixed $account): bool => !isset($owners[(string) $account])));

        return array_values(array_filter([
            ['table' => 'app_user', 'count' => $unconfirmed, 'reason' => 'sign-ups of customers who never confirmed their address'],
            ['table' => 'legacy_customer_address', 'count' => $lonely, 'reason' => 'addresses of an account that is no customer, or of such a sign-up'],
        ], static fn (array $loss): bool => $loss['count'] > 0));
    }

    public function hints(): array
    {
        $move = $this->move();
        $active = static fn (string $person): bool => 'active' === $move['customers'][$move['people'][$person]['customer_id']]['status'];
        $customers = \count(array_filter($this->accounts(), static fn (array $row): bool => 'active' === $row['account_status'] && $active($move['owners'][$row['id']])));
        // No link travels, neither those of today's accounts nor those of the customer area.
        $waiting = [...$this->db->fetchAllAssociative("SELECT person_id, status FROM customer_account WHERE status = 'invited'"), ...$move['accounts']];
        $invited = \count(array_filter($waiting, static fn (array $row): bool => 'invited' === $row['status'] && $active($row['person_id'])));
        $hints = [];

        if ($customers > 0) {
            // The words of the setting in the admin area.
            [$mode, $way] = match ($this->registration->current()) {
                'open'       => ['Open', 'They can register again with the same address.'],
                'invitation' => ['Invitation only', 'They need an invitation, or you open the registration.'],
                default      => ['Closed', 'They can neither register nor be invited before you change it.'],
            };
            $hints[] = \sprintf('Customers who need a new password: %d. Customer registration of this site: %s. %s', $customers, $mode, $way);
        }

        if ($invited > 0) {
            $hints[] = \sprintf('Invited customers whose link stops working: %d. Send the invitations again.', $invited);
        }

        return [] === $hints ? [] : [...$hints, 'The system tells no customer about it, see "Tell your customers" in docs/records-carry-over.md.'];
    }

    public function brokenRules(): array
    {
        return new CustomerRules($this->db)->broken();
    }

    /**
     * A line of the log names a person or a customer (R-31-129). With a person goes a private customer; a company stays and gets the
     * next main person. Children first: SQLite does not enforce the foreign keys here, so nothing goes by itself.
     */
    public function forgetPersons(ErasedPersons $persons): void
    {
        foreach (array_chunk($persons->ids, 200) as $ids) {
            $list = [ArrayParameterType::STRING];
            $customers = array_map(strval(...), $this->db->fetchFirstColumn("SELECT id FROM customer c WHERE id IN (?) OR (kind = 'person' AND EXISTS (SELECT 1 FROM customer_person p WHERE p.customer_id = c.id AND p.id IN (?)))", [$ids, $ids], [...$list, ...$list]));
            // An empty list is none for every engine only with a value that nobody has.
            $gone = [] === $customers ? [''] : $customers;
            $found = array_map(strval(...), $this->db->fetchAllKeyValue('SELECT id, email FROM customer_person WHERE id IN (?) OR customer_id IN (?)', [$ids, $gone], [...$list, ...$list]));
            $people = [] === $found ? [''] : array_map(strval(...), array_keys($found));

            // The log may name only the customer. Then its persons have no line of their own, and what names one of them, such as a
            // mail, goes with the line of the customer.
            foreach ($this->db->fetchAllKeyValue('SELECT id, customer_id FROM customer_person WHERE id IN (?)', [$people], $list) as $person => $customer) {
                if (!\in_array($person, $persons->ids, true)) {
                    $persons->alias((string) $person, (string) $customer);
                }
            }

            foreach ($this->db->fetchAllKeyValue('SELECT id, person_id FROM customer_account WHERE person_id IN (?)', [$people], $list) as $account => $person) {
                $persons->alias((string) $account, (string) $person);
            }
            $contacts = $this->db->fetchFirstColumn("SELECT value FROM customer_contact WHERE kind = 'email' AND (person_id IN (?) OR customer_id IN (?))", [$people, $gone], [...$list, ...$list]);
            $this->db->executeStatement('DELETE FROM customer_contact WHERE person_id IN (?) OR customer_id IN (?)', [$people, $gone], [...$list, ...$list]);
            // A company stays with its book, but not with what the old account of this person brought into it.
            $private = array_keys(array_intersect($persons->references->all(RecordReferences::PRIVATE_ADDRESS), $people));
            $this->db->executeStatement('DELETE FROM customer_address WHERE customer_id IN (?) OR id IN (?)', [$gone, [] === $private ? [''] : $private], [...$list, ...$list]);
            $this->db->executeStatement('DELETE FROM customer_account WHERE person_id IN (?)', [$people], $list);

            // As in the administration (R-31-128): whoever read the company with this person must read it again, and no address
            // keeps the name of the recipient who went.
            $companies = 'SELECT id, main_person_id FROM customer WHERE id IN (SELECT customer_id FROM customer_person WHERE id IN (?)) AND id NOT IN (?)';

            foreach ($this->db->fetchAllKeyValue($companies, [$people, $gone], [...$list, ...$list]) as $company => $main) {
                $this->forgetRecipients(new CustomerId((string) $company), $people);

                if (\in_array($main, $people, true)) {
                    $next = $this->db->fetchOne('SELECT id FROM customer_person WHERE customer_id = ? AND id NOT IN (?) ORDER BY created_at, id', [$company, $people], [ParameterType::STRING, ...$list]);
                    $main = false === $next ? null : $next;
                }
                $this->db->executeStatement('UPDATE customer SET main_person_id = ?, revision = revision + 1, updated_at = ? WHERE id = ?', [$main, $this->clock->now(), $company], [ParameterType::STRING, Types::DATETIME_IMMUTABLE, ParameterType::STRING]);
            }
            $this->db->executeStatement('UPDATE customer SET main_person_id = NULL WHERE id IN (?)', [$gone], $list);
            $this->db->executeStatement('DELETE FROM customer_person WHERE id IN (?)', [$people], $list);
            $this->db->executeStatement('DELETE FROM customer WHERE id IN (?)', [$gone], $list);
            array_push($persons->addresses, ...array_values(array_filter($found, static fn (string $address): bool => '' !== $address)), ...array_map(strval(...), $contacts));
            $persons->found += \count($found);
            $persons->join([...array_keys($found), ...$customers]);
        }
        $persons->references->withdraw($persons->ids);
    }

    /** @param list<string> $gone the ids of persons, also of other customers */
    private function forgetRecipients(CustomerId $id, array $gone): void
    {
        $customer = $this->people->find($id)?->customer;
        $persons = $this->people->persons($id);

        foreach ($persons as $position => $person) {
            if ($customer instanceof Customer && \in_array($person->id, $gone, true)) {
                $this->mentions->clear($customer, array_values($persons), $person, $this->clock->now());
                unset($persons[$position]);
            }
        }
    }

    /**
     * A converted account keeps its number. Where the move joins an existing customer, that customer's
     * number wins and the other stays reserved. No owner travels for a discarded sign-up.
     *
     * @return iterable<Row>
     */
    private function numbers(bool $history): iterable
    {
        $move = $this->move();
        $existing = array_fill_keys($this->db->fetchFirstColumn('SELECT id FROM customer'), true);
        $sql = $history ? 'SELECT * FROM customer_number_change ORDER BY previous_number' : 'SELECT * FROM customer_number ORDER BY issued';

        foreach ($this->db->iterateAssociative($sql) as $row) {
            if ('legacy' === $row['origin']) {
                $person = $move['owners'][$row['owner_id']] ?? null;
                $customer = null === $person ? null : $move['people'][$person]['customer_id'];
                $row['owner_id'] = null === $customer || isset($existing[$customer]) ? null : $customer;
            }

            if (!$history || null !== $row['owner_id']) {
                yield $row;
            }
        }
    }

    /** @param Row $row */
    private function counter(array $row, RecordReferences $references): null
    {
        $last = $row['last_value'];

        if (!is_int($last) || $last < 10000 || null !== $references->get(RecordReferences::NUMBER_COUNTER, '1')) {
            throw new RecordsRefused('Invalid customer number counter.');
        }
        $references->set(RecordReferences::NUMBER_COUNTER, '1', (string) $last);
        // Only temporary trigger allocations can exist here. Older files lack this helper and keep them.
        $this->db->executeStatement("DELETE FROM customer_number WHERE origin = 'record'");
        $this->db->executeStatement('UPDATE customer_number_counter SET last_value = ? WHERE singleton = 1', [$last], [ParameterType::INTEGER]);

        return null;
    }

    /** @param Row $row */
    private function number(array $row, RecordReferences $references): null
    {
        if (null === $references->get(RecordReferences::NUMBER_COUNTER, '1') || !is_string($row['issued']) || 1 !== preg_match('/\A[A-Z0-9-]{1,20}\z/', $row['issued'])) {
            throw new RecordsRefused('Invalid customer number.');
        }
        $this->db->insert('customer_number', ['issued' => $row['issued'], 'origin' => null === $row['owner_id'] ? null : 'record', 'owner_id' => $row['owner_id']], array_fill(0, 3, ParameterType::STRING));

        return null;
    }

    /** @param Row $row */
    private function correction(array $row): null
    {
        $this->db->insert('customer_number_change', ['origin' => 'record'] + $row, array_fill(0, 6, ParameterType::STRING));

        return null;
    }

    /** @return Move the customers and persons, the person of every old account, the open invitations and what a person who was there already does not take over */
    private function move(): array
    {
        $customers = array_column($this->db->fetchAllAssociative('SELECT * FROM customer ORDER BY id'), null, 'id');
        $people = array_column($this->db->fetchAllAssociative('SELECT * FROM customer_person ORDER BY id'), null, 'id');
        $holders = array_flip($this->db->fetchFirstColumn('SELECT person_id FROM customer_account'));
        $owners = $opened = $other = $stopped = $trashed = [];

        foreach ($this->accounts() as $row) {
            $open = 'pending' === $this->state($row);

            // A sign-up has the time of its registration, an invitation has not.
            if ($open && null !== $row['registered_at']) {
                continue;
            }
            $account = (string) $row['id'];
            // Staff and customer in one account become two records. The erasure log addresses both areas by id, so the ids must differ.
            $id = [self::CUSTOMER] === json_decode((string) $row['profiles'], true) ? $account : RecordReferences::secondId($account);
            $blocked = \in_array($row['account_status'], ['trash', 'deactivated'], true) ? ['status' => 'trash', 'trashed_at' => $this->clock->now()->format('Y-m-d H:i:s')] : [];
            $person = $owners[$account] = (string) ($row['person'] ?? $id);
            $customer = (string) ($people[$person]['customer_id'] ?? RecordReferences::customerIdOf($person));

            $company = CustomerKind::Company->value === ($customers[$customer]['kind'] ?? null);

            if ([] !== $blocked && ($company || 'trash' !== (null === $row['person'] ? $row['account_status'] : $customers[$customer]['status']))) {
                $stopped[$account] = true;
            }

            if (null === $row['person']) {
                // What staff entered stays hidden from the customer until staff share it (R-31-104).
                $source = $open ? 'staff' : 'customer';
                $people[$person] = ['id' => $person, 'customer_id' => $customer, 'profile_source' => $source, 'job_function' => null, 'held_since' => null] + $row;
                $customers[$customer] = ['id' => $customer, 'kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => $source, 'shared_at' => null, 'revision' => 1] + $blocked + ['status' => 'active', 'trashed_at' => null, 'created_at' => $row['created_at'], 'updated_at' => $row['updated_at']];
            } else {
                // Somebody with this address is a person already and keeps their own name. A blocked account blocks that person too.
                $other[$account] = $this->other($people[$person], $row);

                if ('active' === $row['account_status'] && 'trash' === $customers[$customer]['status']) {
                    $trashed[$account] = true;
                }

                if (!$company) {
                    $customers[$customer] = 'trash' === $customers[$customer]['status'] ? $customers[$customer] : $blocked + $customers[$customer];
                }
            }
            // What happened to an old account concerns the person. A private customer is this person; a company has others, who
            // still sign in, so there the person alone is shut out and cannot come back by registering.
            $locked = $company && [] !== $blocked;

            if (($open || $locked) && !isset($holders[$person])) {
                $opened[] = ['id' => $id, 'person_id' => $person, 'password_hash' => null, 'status' => $locked ? 'deactivated' : 'invited', 'deactivated_from' => $locked ? 'invited' : null, 'security_version' => 1, 'version' => 1, 'invited_at' => $row['invited_at'] ?? ($open ? $row['created_at'] : null), 'confirmed_at' => null, 'last_login_at' => null, 'created_at' => $row['created_at']];
            }
        }

        return ['customers' => $customers, 'people' => $people, 'owners' => $owners, 'accounts' => $opened, 'other' => $other, 'blocked' => $stopped, 'trashed' => $trashed];
    }

    /**
     * @param Row $person
     * @param Row $account
     *
     * @return array{name: ?string, locale: ?string} what is different in the account
     */
    private function other(array $person, array $account): array
    {
        $name = trim((string) $account['last_name']);
        $known = [trim($person['first_name'] . ' ' . $person['last_name']), trim((string) $person['last_name'])];

        return ['name' => '' === $name || \in_array($name, $known, true) ? null : $name, 'locale' => $account['locale'] === $person['locale'] ? null : (string) $account['locale']];
    }

    /**
     * The state before the trash or the deactivation, by the rule of a restore or a reactivation today.
     *
     * @param Row $row
     */
    private function state(array $row): string
    {
        $state = $row['account_status'];
        $never = null === $row['password_hash'] ? 'pending' : 'active';

        if ('trash' === $state) {
            $state = $row['prior_status'] ?? $never;
        }

        if ('deactivated' === $state) {
            $state = $row['deactivated_from'] ?? $never;
        }

        return (string) $state;
    }

    /** @return iterable<array<string, mixed>> */
    private function invited(): iterable
    {
        yield from $this->db->iterateAssociative('SELECT * FROM customer_account ORDER BY id');

        yield from $this->move()['accounts'];
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function invite(array $row, RecordReferences $references): array
    {
        $references->owners->enter(IdKind::CustomerAccount, (string) $row['id'], (string) $row['person_id']);

        // Nobody invites a person who lies in the trash.
        if ('invited' === $row['status'] && 'active' === $this->db->fetchOne('SELECT c.status FROM customer c JOIN customer_person p ON p.customer_id = c.id WHERE p.id = ?', [$row['person_id']])) {
            $references->note(self::INVITED, about: (string) $row['person_id']);
        }

        return $row;
    }

    /** @return iterable<array<string, mixed>> */
    private function addresses(): iterable
    {
        yield from $this->db->iterateAssociative('SELECT id, customer_id, source, shared_at, created_at, updated_at, postal FROM customer_address ORDER BY id');
        ['owners' => $owners, 'people' => $people, 'customers' => $customers] = $this->move();

        foreach ($this->db->iterateAssociative('SELECT id, user_id, created_at, postal FROM legacy_customer_address ORDER BY id') as $row) {
            $owner = $owners[(string) $row['user_id']] ?? null;

            if (null !== $owner) {
                $customer = $people[$owner]['customer_id'];

                // They are private; in the book of a company every colleague would read them.
                yield ['id' => $row['id'], 'customer_id' => $customer, 'source' => CustomerKind::Company->value === $customers[$customer]['kind'] ? 'staff' : 'customer', 'shared_at' => null, 'created_at' => $row['created_at'], 'updated_at' => $row['created_at'], 'postal' => $this->postal((string) $row['postal'])];
            }
        }
    }

    /** One name field became two; the old one goes unsplit into the last name (R-31-64). */
    private function postal(string $json): string
    {
        $postal = (array) json_decode($json, true, 4, \JSON_THROW_ON_ERROR);
        $name = $postal['name'] ?? '';
        unset($postal['name']);

        return json_encode(['firstName' => '', 'lastName' => $name] + $postal, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_SLASHES|\JSON_UNESCAPED_UNICODE);
    }

    /** @return iterable<array<string, mixed>> */
    private function links(): iterable
    {
        foreach ($this->db->iterateAssociative('SELECT id, main_person_id, default_billing_address_id, default_shipping_address_id FROM customer ORDER BY id') as $row) {
            yield ['id' => $row['id'], 'account' => null, 'person' => $row['main_person_id'], 'billing' => $row['default_billing_address_id'], 'shipping' => $row['default_shipping_address_id'], 'name' => null, 'locale' => null, 'blocked' => false, 'trashed' => false, 'hidden' => null];
        }
        $books = [];

        foreach ($this->db->fetchAllKeyValue('SELECT id, user_id FROM legacy_customer_address ORDER BY id') as $address => $account) {
            $books[$account][] = $address;
        }
        $defaults = $this->db->fetchAllKeyValue('SELECT user_id, default_id FROM legacy_customer');
        $move = $this->move();

        foreach ($move['owners'] as $account => $person) {
            $company = CustomerKind::Company->value === $move['customers'][$move['people'][$person]['customer_id']]['kind'];
            $default = $company ? null : $defaults[$account] ?? null;

            yield ['id' => $person, 'account' => $account, 'person' => $person, 'billing' => $default, 'shipping' => $default, 'blocked' => isset($move['blocked'][$account]), 'trashed' => isset($move['trashed'][$account]), 'hidden' => $company && isset($books[$account]) ? json_encode($books[$account], \JSON_THROW_ON_ERROR) : null] + ($move['other'][$account] ?? ['name' => null, 'locale' => null]);
        }
    }

    /**
     * A row names a customer with the main person, or an old account with its person. In a file of v3.9 every row names the person.
     *
     * @param array<string, bool|int|string|null> $row
     */
    private function link(array $row, RecordReferences $references): null
    {
        $id = (string) $row['id'];
        $customer = $references->owners->ownerOf(IdKind::Person, $id) ?? $id;
        $person = $row['person'] ?? ($customer === $id ? null : $id);

        if (null !== $person) {
            $this->db->executeStatement('UPDATE customer SET main_person_id = ? WHERE id = ? AND main_person_id IS NULL', [$person, $customer], [ParameterType::STRING, ParameterType::STRING]);
        }

        if (null !== $row['account']) {
            $references->owners->enter(IdKind::OldAccount, (string) $row['account'], $id);
        }

        // The lists name the customer, whom staff open by this id; the note goes when the person or the customer is erased again.
        if (null !== $row['name'] || null !== $row['locale']) {
            $references->note(self::OTHER_NAME, $customer . ': ' . implode(', ', array_filter([$row['name'], $row['locale']], \is_string(...))), $id);
        }

        if (true === $row['blocked']) {
            $company = CustomerKind::Company->value === $this->db->fetchOne('SELECT kind FROM customer WHERE id = ?', [$customer]);
            $out = 'deactivated' === $this->db->fetchOne('SELECT status FROM customer_account WHERE person_id = ?', [$id]);
            $references->note($company ? ($out ? self::LOCKED : self::KEPT) : self::BLOCKED, $customer, $id);
        }

        if (null !== $row['hidden']) {
            $references->note(self::PRIVATE_ADDRESSES, $customer, $id);

            foreach ((array) json_decode((string) $row['hidden'], true, 2, \JSON_THROW_ON_ERROR) as $address) {
                $references->set(RecordReferences::PRIVATE_ADDRESS, (string) $address, $id);
            }
        }

        if (true === $row['trashed']) {
            $references->note(self::TRASHED, $customer, $id);
        }

        foreach (['billing', 'shipping'] as $use) {
            if (null !== $row[$use]) {
                $this->default($customer, $use, (string) $row[$use], $references);
            }
        }

        return null;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function customer(array $row, RecordReferences $references): array
    {
        $references->owners->enter(IdKind::Customer, (string) $row['id']);

        return $row;
    }

    /**
     * Who stays behind while the mails come along: with the kind of the id nobody else can get them.
     *
     * @return iterable<array<string, mixed>>
     */
    private function absent(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM customer_registration ORDER BY id') as $id) {
            yield ['id' => $id, 'kind' => 'registration'];
        }
        $owners = $this->move()['owners'];

        foreach ($this->accounts() as $row) {
            if (!isset($owners[(string) $row['id']])) {
                yield ['id' => $row['id'], 'kind' => 'account'];
            }
        }
    }

    /** @param array<string, bool|int|string|null> $row */
    private function leave(array $row, RecordReferences $references): null
    {
        $references->owners->enter(match ($row['kind']) {
            'registration' => IdKind::Registration,
            'account'      => IdKind::OldAccount,
            default        => throw new RecordsRefused('The record file names somebody of a kind this release does not know.'),
        }, (string) $row['id']);

        return null;
    }

    /**
     * Every person says whose they are, so that a row which names the person finds the customer.
     *
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function person(array $row, RecordReferences $references): array
    {
        $references->owners->enter(IdKind::Person, (string) $row['id'], (string) $row['customer_id']);

        return $row;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function address(array $row, RecordReferences $references): array
    {
        if (\is_string($row['postal'])) {
            $row['postal'] = RecordNames::compose($row['postal'], 'firstName', 'lastName', 'company');
        }

        // In a file of v3.9 the owner is the person. No customer has the id of a person (`RecordIds`), so a customer is never translated.
        return ['customer_id' => $references->owners->ownerOf(IdKind::Person, (string) $row['customer_id']) ?? $row['customer_id']] + $row;
    }

    /**
     * By the rules of the migration (R-31-140): the person keeps the id, what staff shared was the name, and a telephone becomes a
     * contact detail of the person.
     *
     * @param array<mixed> $row
     *
     * @return list<array{string, array<string, bool|int|string|null>}>|null
     */
    private function earlierCustomer(array $row): ?array
    {
        if (self::FORMER !== array_values(array_intersect(self::FORMER, array_keys($row))) || \count(self::FORMER) !== \count($row)) {
            return null;
        }

        /** @var array<string, bool|int|string|null> $row */
        $customer = RecordReferences::customerIdOf((string) $row['id']);
        $times = ['created_at' => $row['created_at'], 'updated_at' => $row['updated_at']];
        $rows = [
            ['customer', ['id' => $customer, 'kind' => 'person', 'company_name' => null, 'vat_id' => null, 'source' => $row['profile_source'], 'shared_at' => null] + array_intersect_key($row, ['trashed_at' => true, 'status' => true, 'revision' => true]) + $times],
            ['customer_person', ['customer_id' => $customer, 'held_since' => null] + array_diff_key($row, ['phone' => true, 'trashed_at' => true, 'status' => true, 'revision' => true])],
        ];

        return null === $row['phone'] ? $rows : [...$rows, ['customer_contact', ['id' => RecordReferences::secondId((string) $row['id']), 'customer_id' => $customer, 'person_id' => $row['id'], 'kind' => ContactKind::Phone->value, 'value' => $row['phone'], 'label' => null, 'source' => $row['profile_source'], 'shared_at' => $row['shared_at']] + $times]];
    }

    /**
     * @param array<mixed> $row
     *
     * @return list<array{string, array<string, bool|int|string|null>}>|null
     */
    private function earlierAccount(array $row): ?array
    {
        if (!\array_key_exists('customer_id', $row)) {
            return null;
        }

        /* @var array<string, bool|int|string|null> $row */
        return [[self::ACCOUNT, ['person_id' => $row['customer_id']] + array_diff_key($row, ['customer_id' => true])]];
    }

    /** The customer's own choice comes first in the file and stays; the one of the old account only fills a gap. */
    private function default(string $customer, string $use, string $address, RecordReferences $references): void
    {
        $column = 'default_' . $use . '_address_id';
        $present = $this->db->fetchOne('SELECT ' . $column . ' FROM customer WHERE id = ?', [$customer]);

        if (null === $present) {
            $this->db->update('customer', [$column => $address], ['id' => $customer]);
        } elseif ($present !== $address) {
            $references->note(self::OTHER_DEFAULT, $customer . ': ' . $address . ' (' . $use . ')', $customer);
        }
    }

    /** @return list<array<string, mixed>> */
    private function accounts(): array
    {
        return $this->db->fetchAllAssociative(self::ACCOUNTS, ['%"' . self::CUSTOMER . '"%'], [ParameterType::STRING]);
    }
}
