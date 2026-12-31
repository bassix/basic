<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\Persistence\Person;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\LegacyCustomer;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonExists;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\CustomerName;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonStatus;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\FoldedText;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\TelephoneDigits;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Core\Shared\Infrastructure\Persistence\LoweredText;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception as DriverFailure;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Types\Types;

/**
 * DBAL tables without ORM mapping (decision D1 of #2506). SQLite runs without foreign key enforcement, so no cascade
 * may be relied on: every dependent row is removed here, in the order the keys ask for.
 *
 * In the calls of a write (`find`, `person`, `persons`, `holderOf`, `add`, `replace`, `addPerson`, `updatePerson`, `erasePerson`,
 * `holdTrashed`, `erase`, `endSessions`) a failure of the driver leaves here as the refusal `store_unavailable` with its cause, so that a bulk
 * request can report it for its row and keep the results of the rows before it.
 */
final readonly class DbalPeople implements People, \App\Core\Shared\Application\CustomerIdentityClaims
{
    private const string ADDRESS = PersonInput::ADDRESS;

    private const string PERSON = 'p.id AS person_id, p.customer_id AS person_customer_id, p.email, p.first_name, p.last_name, p.job_function, p.locale, p.profile_source, p.shared_at AS person_shared_at, p.verified_at, p.held_since, p.created_at AS person_created_at, p.updated_at AS person_updated_at';

    private const string SELECT = 'SELECT c.id, c.kind, c.company_name, c.vat_id, c.source, c.shared_at, c.main_person_id, c.trashed_at, c.status, c.revision, c.created_at, c.updated_at, '
        . self::PERSON . ', a.id AS account_id, a.status AS account_status, a.last_login_at AS account_last_login_at, a.invited_at AS account_invited_at';

    /** One row for each customer, also with several persons. */
    private const string FROM_CUSTOMER = ' FROM customer c LEFT JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id LEFT JOIN customer_account a ON a.person_id = p.id';

    private const string FROM_PERSON = ' FROM customer_person p JOIN customer c ON c.id = p.customer_id LEFT JOIN customer_account a ON a.person_id = p.id';

    // On a directory of 10,000 customers count only the returned page, using idx_cust_person_customer.
    private const string PERSON_COUNT = ', (SELECT COUNT(*) FROM customer_person cp WHERE cp.customer_id = c.id) AS person_count';

    private const array CUSTOMER_TYPES = [
        'main_person_id' => Types::STRING,
        'id'             => Types::STRING,
        'kind'           => Types::STRING,
        'company_name'   => Types::STRING,
        'vat_id'         => Types::STRING,
        'source'         => Types::STRING,
        'shared_at'      => Types::DATETIME_IMMUTABLE,
        'trashed_at'     => Types::DATETIME_IMMUTABLE,
        'status'         => Types::STRING,
        'revision'       => Types::INTEGER,
        'created_at'     => Types::DATETIME_IMMUTABLE,
        'updated_at'     => Types::DATETIME_IMMUTABLE,
    ];

    private const array PERSON_TYPES = [
        'id'             => Types::STRING,
        'customer_id'    => Types::STRING,
        self::ADDRESS    => Types::STRING,
        'first_name'     => Types::STRING,
        'last_name'      => Types::STRING,
        'job_function'   => Types::STRING,
        'locale'         => Types::STRING,
        'profile_source' => Types::STRING,
        'shared_at'      => Types::DATETIME_IMMUTABLE,
        'verified_at'    => Types::DATETIME_IMMUTABLE,
        'created_at'     => Types::DATETIME_IMMUTABLE,
        'updated_at'     => Types::DATETIME_IMMUTABLE,
    ];

    public function __construct(private Connection $db, private SessionRows $sessions, private ForgetMailRecords $mails)
    {
    }

    public function claimed(string $email): bool
    {
        return null !== $this->holderOf($email);
    }

    public function retryable(\Throwable $error): bool
    {
        return Contention::in($error) || ($error instanceof Rejected && $error->getPrevious() instanceof \Throwable && Contention::in($error->getPrevious()));
    }

    public function legacyOwner(string $email): ?string
    {
        return $this->legacyCustomer($email)['id'] ?? null;
    }

    public function legacyCustomer(string $email): ?array
    {
        $row = $this->reached(fn (): array|false => $this->db->fetchAssociative(
            'SELECT id, status FROM app_user WHERE email = ? AND CONCAT(\'\', profiles) LIKE \'%"ROLE_CUSTOMER"%\'',
            [$email],
            [ParameterType::STRING],
        ));

        return false === $row ? null : ['id' => (string) $row['id'], 'status' => (string) $row['status']];
    }

    public function find(CustomerId $id): ?PersonRecord
    {
        return $this->one(self::SELECT . self::PERSON_COUNT . ", (SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = c.id) AS issued" . self::FROM_CUSTOMER . ' WHERE c.id = ?', $id->value);
    }

    public function members(CustomerId $id): array
    {
        // idx_cust_person_customer narrows even 10,000 customers to one group. Sort at most 50 rows.
        $sql = self::SELECT . ', NULL AS issued FROM customer c LEFT JOIN customer_person p ON p.customer_id = c.id'
            . ' LEFT JOIN customer_account a ON a.person_id = p.id WHERE c.id = ?'
            . ' ORDER BY CASE WHEN p.id = c.main_person_id THEN 0 ELSE 1 END, p.created_at, p.id';

        return $this->reached(fn (): array => array_map($this->record(...), $this->db->fetchAllAssociative($sql, [$id->value], [ParameterType::STRING])));
    }

    public function person(PersonId $id): ?PersonRecord
    {
        return $this->one(self::SELECT . self::PERSON_COUNT . ", (SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = c.id) AS issued" . self::FROM_PERSON . ' WHERE p.id = ?', $id->value);
    }

    public function persons(CustomerId $id): array
    {
        $rows = $this->reached(fn (): array => $this->db->fetchAllAssociative('SELECT ' . self::PERSON . ' FROM customer_person p WHERE p.customer_id = ? ORDER BY p.created_at, p.id', [$id->value], [ParameterType::STRING]));

        return array_map($this->somebody(...), $rows);
    }

    public function holderOf(string $email): ?array
    {
        $row = $this->reached(fn (): array|false => $this->db->fetchAssociative(
            'SELECT p.id, p.customer_id, c.status, (SELECT COUNT(*) FROM customer_person o WHERE o.customer_id = p.customer_id) AS persons FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.email = ?',
            [$email],
            [ParameterType::STRING],
        ));

        return false === $row ? null : [
            'person'   => new PersonId((string) $row['id']),
            'customer' => new CustomerId((string) $row['customer_id']),
            'trashed'  => PersonStatus::Trash->value === $row['status'],
            'persons'  => (int) $row['persons'],
        ];
    }

    public function add(Customer $customer, ?Person $main): void
    {
        $this->reached(function () use ($customer, $main): void {
            // Each row names the other one, so the customer stands without its main person until that person is there.
            $this->db->insert('customer', ['id' => $customer->id] + $this->ofCustomer($customer), self::CUSTOMER_TYPES);

            if ($main instanceof Person) {
                $this->insert($main);
            }
        });
    }

    public function replace(Customer $customer, Customer $before, ?Person $person = null): bool
    {
        return $this->reached(function () use ($customer, $before, $person): bool {
            $values = $this->ofCustomer($customer);

            if ($before->mainPersonId !== $customer->mainPersonId) {
                $values['main_person_id'] = $customer->mainPersonId;
            }

            if (1 !== $this->db->update('customer', $values, ['id' => $before->id, 'revision' => $before->revision], self::CUSTOMER_TYPES)) {
                return false;
            }

            if ($person instanceof Person) {
                $this->store($person, $before->id);
            }

            if (PersonStatus::Trash === $customer->status && PersonStatus::Trash !== $before->status) {
                // The trash ends what every person is signed in with, also when no request arrives before a restore (R-31-58).
                $this->db->executeStatement('UPDATE customer_account SET security_version = security_version + 1 WHERE person_id IN (SELECT id FROM customer_person WHERE customer_id = ?)', [$customer->id], [ParameterType::STRING]);
            }

            return true;
        });
    }

    public function addPerson(Person $person): void
    {
        $this->reached(fn () => $this->insert($person));
    }

    public function updatePerson(Person $person): void
    {
        $this->reached(fn () => $this->store($person, $person->customerId));
    }

    public function addressGiven(Person $person, \DateTimeImmutable $at): void
    {
        $this->reached(function () use ($person, $at): void {
            $this->db->executeStatement('UPDATE customer_person SET held_since = ? WHERE id = ?', [$at, $person->id], [Types::DATETIME_IMMUTABLE, ParameterType::STRING]);
            $this->hide(['customer_person' => 'id', 'customer_contact' => 'person_id'], $person->id);
            $this->hideUnlessHeld($person->customerId, $person->id);
        });
    }

    public function withdrawShares(CustomerId $id): void
    {
        $this->reached(function () use ($id): void {
            foreach (['customer' => 'id', 'customer_person' => 'customer_id', 'customer_address' => 'customer_id', 'customer_contact' => 'customer_id'] as $table => $column) {
                $this->db->executeStatement('UPDATE ' . $table . ' SET shared_at = NULL WHERE ' . $column . ' = ?', [$id->value], [ParameterType::STRING]);
            }
        });
    }

    public function erasePerson(PersonId $id): void
    {
        $this->reached(function () use ($id): void {
            $person = $this->db->fetchAssociative('SELECT customer_id, email FROM customer_person WHERE id = ?', [$id->value], [ParameterType::STRING]);

            if (false === $person) {
                return;
            }

            // Erasure replay uses this same boundary. A successor needs a fresh sharing decision.
            if (false !== $this->db->fetchOne('SELECT 1 FROM customer_account WHERE person_id = ?', [$id->value], [ParameterType::STRING])) {
                $this->hideUnlessHeld($person['customer_id'], $id->value);
            }
            $addresses = [$person[self::ADDRESS], ...$this->db->fetchFirstColumn("SELECT value FROM customer_contact WHERE person_id = ? AND kind = 'email'", [$id->value], [ParameterType::STRING])];
            $next = $this->db->fetchOne('SELECT id FROM customer_person WHERE customer_id = ? AND id <> ? ORDER BY created_at, id', [$person['customer_id'], $id->value], [ParameterType::STRING, ParameterType::STRING]);
            $this->db->executeStatement('UPDATE customer SET main_person_id = ? WHERE id = ? AND main_person_id = ?', [\is_string($next) ? $next : null, $person['customer_id'], $id->value], [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING]);
            $this->delete([
                'DELETE FROM customer_contact WHERE person_id = ?',
                'DELETE FROM customer_account WHERE person_id = ?',
                'DELETE FROM customer_person WHERE id = ?',
            ], $id->value);
            $this->forget($addresses);
        });
    }

    public function holdTrashed(CustomerId $id, int $revision): bool
    {
        // A write that changes the row, so that every engine counts it and locks it: the revision goes with the row
        // in the same transaction, or returns with a rollback.
        return 1 === $this->reached(fn (): int|string => $this->db->executeStatement(
            "UPDATE customer SET revision = revision + 1 WHERE id = ? AND revision = ? AND status = 'trash'",
            [$id->value, $revision],
            [ParameterType::STRING, ParameterType::INTEGER],
        ));
    }

    public function erase(CustomerId $id): void
    {
        $this->reached(function () use ($id): void {
            $addresses = $this->db->fetchFirstColumn("SELECT email FROM customer_person WHERE customer_id = ? UNION SELECT value FROM customer_contact WHERE customer_id = ? AND kind = 'email'", [$id->value, $id->value], [ParameterType::STRING, ParameterType::STRING]);
            // Children first: the contact details, the addresses, the sign-ins, the persons, then the customer.
            $this->delete([
                'DELETE FROM customer_contact WHERE customer_id = ?',
                'DELETE FROM customer_address WHERE customer_id = ?',
                'DELETE FROM customer_account WHERE person_id IN (SELECT id FROM customer_person WHERE customer_id = ?)',
                'DELETE FROM customer_person WHERE customer_id = ?',
                'DELETE FROM customer WHERE id = ?',
            ], $id->value);
            $this->forget($addresses);
        });
    }

    public function endSessions(array $ids): void
    {
        $this->reached(fn () => $this->sessions->removeNaming(SessionRows::CUSTOMER, array_map(static fn (CustomerId|PersonId $id): string => $id->value, $ids)));
    }

    public function page(AdminListWindow $window, string $search, string $locale, string $kind, string $view, string $sort, string $direction, bool $combined = false, bool $accounts = true): array
    {
        $legacy = ['CONCAT(\'\', u.profiles) LIKE \'%"ROLE_CUSTOMER"%\''];
        $bindings = [];

        if ('' !== $locale) {
            $legacy[] = 'u.locale = ?';
            $bindings[] = $locale;
        }
        $where = [];
        $parameters = [];

        foreach (['p.locale' => $locale, 'c.kind' => $kind] as $column => $value) {
            if ('' !== $value) {
                $where[] = $column . ' = ?';
                $parameters[] = $value;
            }
        }
        $match = '';
        $matchValues = [];
        $needle = FoldedText::spellings($search)[0];

        if ('' !== $needle) {
            $platform = $this->db->getDatabasePlatform();
            // SQLite LOWER folds ASCII only. Match each accented letter independently and quote GLOB syntax.
            $glob = $platform instanceof SQLitePlatform && !mb_check_encoding($needle, 'ASCII');
            $lower = LoweredText::matching($needle, $platform);
            $has = static fn (string $column): string => $glob ? "LOWER($column) GLOB ?" : $lower->sql($column) . " LIKE ? ESCAPE '!'";
            $name = $platform->getConcatExpression("COALESCE(sp.first_name, '')", "' '", "COALESCE(sp.last_name, '')");
            $digits = TelephoneDigits::needle($needle);
            [$comparison, $numbers] = null === $digits ? ['', []] : TelephoneFilter::match(TelephoneFilter::digits(), 'sc.value', $digits, $needle);
            $telephone = [] === $numbers ? '' : " OR (sc.kind IN ('phone', 'mobile', 'fax') AND ($comparison))";
            $where[] = '(' . $has('n.issued') . ' OR ' . $has("COALESCE(c.company_name, '')") . ' OR ' . $has("COALESCE(c.vat_id, '')")
                . ' OR c.id IN (SELECT sp.customer_id FROM customer_person sp WHERE (' . $has("COALESCE(sp.email, '')") . ' OR ' . $has($name) . '))'
                . ' OR c.id IN (SELECT sa.customer_id FROM customer_address sa WHERE (' . $has($this->postalText()) . '))'
                . ' OR c.id IN (SELECT sc.customer_id FROM customer_contact sc WHERE (' . $has('sc.value') . $telephone . ')))';

            $legacy[] = '(' . $has('n.issued') . ' OR ' . $has('u.display_name') . ' OR ' . $has('u.email') . ')';
            $pattern = '%' . strtr($needle, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';

            if ($glob) {
                $letters = ['*' => '[*]', '?' => '[?]', '[' => '[[]'];

                foreach (mb_str_split($needle) as $letter) {
                    $upper = 'ß' === $letter ? 'ẞ' : mb_strtoupper($letter);

                    if (mb_ord($letter) >= 128 && $upper !== $letter && 1 === mb_strlen($upper)) {
                        // Latin digraphs have a third spelling in names, for example ǆ, Ǆ and ǅ.
                        $title = mb_convert_case($letter, MB_CASE_TITLE_SIMPLE);
                        $letters[$letter] = '[' . implode('', array_unique([$letter, $upper, $title])) . ']';
                    }
                }
                $pattern = '*' . strtr($needle, $letters) . '*';
            }
            // What each comparison above binds, in the order of its placeholders.
            $values = $glob ? [$pattern] : [...$lower->operands, $pattern];

            if ($combined) {
                $matchValues = array_combine(array_map(static fn (int $position): string => 'value' . $position, array_keys($values)), $values);
                $named = static function (string $comparisons) use ($values): string {
                    $position = 0;

                    return (string) preg_replace_callback('/\?/', static function () use (&$position, $values): string {
                        return ':value' . ($position++ % \count($values));
                    }, $comparisons);
                };
                $index = 0;
                $match = $named($has("COALESCE(sp.email, '')") . ' OR ' . $has($name) . ' OR ' . $has('sc.value'))
                    . preg_replace_callback('/\?/', static function () use (&$index, &$matchValues, $numbers): string {
                        $key = 'digits' . $index;
                        $matchValues[$key] = $numbers[$index++];

                        return ':' . $key;
                    }, $telephone);
                $customerMatch = $has('n.issued') . ' OR ' . $has('c.company_name') . ' OR ' . $has('c.vat_id')
                    . ' OR c.id IN (SELECT sa.customer_id FROM customer_address sa WHERE sa.customer_id IN (:ids) AND ' . $has($this->postalText()) . ')';
                $match .= ' OR (sp.id = c.main_person_id AND (' . $named($customerMatch) . '))';
            }
            array_push($bindings, ...array_merge(...array_fill(0, 3, $values)));
            array_push($parameters, ...array_merge(...array_fill(0, 7, $values)));

            array_push($parameters, ...$numbers);
        }
        // At 10,000 owners each substring search can scan its child table once, even with empty statistics.
        // A membership set avoids multiplying counts or scanning a grouped result for each owner.
        $held = $accounts ? 'CASE WHEN c.id IN (SELECT hp.customer_id FROM customer_person hp JOIN customer_account ha ON ha.person_id = hp.id) THEN 1 ELSE 0 END' : '0';
        $holderJoin = '';
        $holderColumn = '';
        $legacyColumn = '';
        $byLogin = $accounts && 'lastLogin' === $sort;
        $grouped = $accounts && ($byLogin || $this->db->getDatabasePlatform() instanceof PostgreSQLPlatform);

        if ($grouped) {
            // Share the holder key between counts and page without a correlated join per pair.
            $login = $byLogin ? ', MAX(ha.last_login_at) AS signed_in' : '';
            $holderJoin = ' LEFT JOIN (SELECT hp.customer_id, MIN(hp.id) AS account_person' . $login . ' FROM customer_person hp JOIN customer_account ha ON ha.person_id = hp.id GROUP BY hp.customer_id) holders ON holders.customer_id = c.id';
            $held = 'CASE WHEN holders.account_person IS NULL THEN 0 ELSE 1 END';
            $holderColumn = ', holders.account_person';
            $legacyColumn = ', NULL';

            if ($byLogin) {
                $holderColumn .= ', holders.signed_in';
                $legacyColumn .= ', u.last_login_at';
            }
        }
        $scope = [] === $where ? '' : ' WHERE ' . implode(' AND ', $where);
        $owners = "SELECT c.id AS owner_id, 'record' AS origin, c.status AS state, $held AS held, c.created_at AS dated,"
            . " LOWER(COALESCE(c.company_name, p.last_name, p.first_name, p.email, '')) AS surname,"
            . " LOWER(COALESCE(p.first_name, '')) AS given_name, p.email AS address, n.issued$holderColumn"
            . " FROM customer c JOIN customer_number n ON n.origin = 'record' AND n.owner_id = c.id LEFT JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id$holderJoin" . $scope;

        if ($combined && 'company' !== $kind) {
            $owners .= " UNION ALL SELECT u.id, 'legacy', CASE WHEN u.status = 'trash' THEN 'trash' ELSE 'active' END,"
                . " 1, u.created_at, LOWER(COALESCE(NULLIF(u.display_name, ''), u.email)), '', u.email, n.issued$legacyColumn FROM app_user u JOIN customer_number n ON n.origin = 'legacy' AND n.owner_id = u.id WHERE " . implode(' AND ', $legacy);
            array_push($parameters, ...$bindings);
        }
        $types = array_fill(0, \count($parameters), ParameterType::STRING);
        // A left join keeps the totals even for a page past the end. Counts and items share one statement snapshot.
        $totals = "SELECT COUNT(CASE WHEN state = 'active' AND held = 0 THEN 1 END) AS guests,"
            . " COUNT(CASE WHEN state = 'active' AND held = 1 THEN 1 END) AS members,"
            . " COUNT(CASE WHEN state = 'trash' THEN 1 END) AS trashed FROM owners";
        $filter = match ($view) {
            'guest'   => "state = 'active' AND held = 0",
            'account' => "state = 'active' AND held = 1",
            'trash'   => "state = 'trash'",
            default   => "state = 'active'",
        };
        $way = 'desc' === $direction ? 'DESC' : 'ASC';
        $order = match ($sort) {
            'lastLogin'   => "CASE WHEN f.signed_in IS NULL THEN 1 ELSE 0 END ASC, f.signed_in $way",
            'number'      => "LENGTH(f.issued) $way, f.issued $way",
            'name'        => $this->directoryName('f.surname') . " $way, " . $this->directoryName('f.given_name') . " $way, LOWER(COALESCE(f.address, '')) $way",
            self::ADDRESS => "CASE WHEN f.address IS NULL THEN 1 ELSE 0 END ASC, f.address $way",
            default       => "f.dated $way",
        } . ', f.origin, f.owner_id';

        if ('' !== $needle) {
            $order = 'CASE WHEN LOWER(f.issued) = ? THEN 0 ELSE 1 END, ' . $order;
            $parameters[] = $needle;
            $types[] = ParameterType::STRING;
        }
        // Project the holder key inside the limited window. Joining on a correlated expression can repeat
        // the lookup for every potential join pair. Probe idx_cust_person_customer and uniq_cust_account_person.
        $key = $accounts && !$grouped ? ", CASE WHEN f.origin = 'record' AND f.held = 1 THEN (SELECT MIN(hp.id) FROM customer_person hp JOIN customer_account ha ON ha.person_id = hp.id WHERE hp.customer_id = f.owner_id) END AS account_person" : '';
        $windowed = "SELECT f.*$key FROM owners f WHERE $filter ORDER BY $order LIMIT ? OFFSET ?";
        $select = $accounts ? self::SELECT : 'SELECT c.*, ' . self::PERSON
            . ', NULL AS account_id, NULL AS account_status, NULL AS account_last_login_at, NULL AS account_invited_at';
        // Resolve only the page by primary key. A main person with an account already supplies its own details.
        $holder = $accounts ? ' LEFT JOIN customer_person h ON h.id = f.account_person AND h.customer_id = c.id AND a.id IS NULL AND h.id <> p.id LEFT JOIN customer_account ha ON ha.person_id = h.id' : '';

        if ($accounts) {
            $select .= ', h.id AS holder_id, h.email AS holder_email, h.first_name AS holder_first, h.last_name AS holder_last, h.locale AS holder_locale, h.verified_at AS holder_verified, h.profile_source AS holder_source, h.shared_at AS holder_shared, h.job_function AS holder_function, ha.status AS holder_status, ha.last_login_at AS holder_login, ha.invited_at AS holder_invited';
        }
        $rows = DirectoryRead::rows($this->db, fn (): array => $this->db->fetchAllAssociative(
            "WITH owners AS ($owners) " . $select . ', totals.*' . self::PERSON_COUNT . ", f.issued, f.origin, u.id AS user_id, u.display_name, u.email AS mailbox, u.locale AS language_code, u.status AS user_state, u.version, u.profiles, u.created_at AS registered, u.last_login_at AS login_date FROM ($totals) totals LEFT JOIN ($windowed) f ON 1 = 1"
            . " LEFT JOIN app_user u ON f.origin = 'legacy' AND u.id = f.owner_id"
            . " LEFT JOIN customer c ON f.origin = 'record' AND c.id = f.owner_id LEFT JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id"
            . ($accounts ? ' LEFT JOIN customer_account a ON a.person_id = p.id' : '') . $holder . ' ORDER BY ' . $order,
            [...$parameters, $window->size, ($window->page - 1) * $window->size, ...('' === $needle ? [] : [$needle])],
            [...$types, ParameterType::INTEGER, ParameterType::INTEGER, ...('' === $needle ? [] : [ParameterType::STRING])],
        ));

        $summary = $rows[0] ?? throw new \LogicException('Missing directory totals.');
        $counts = ['all' => (int) $summary['guests'] + (int) $summary['members'], 'guest' => (int) $summary['guests'], 'account' => (int) $summary['members'], 'trash' => (int) $summary['trashed']];

        if (null === $summary['origin']) {
            $rows = [];
        } elseif ($combined) {
            $rows = $this->directoryContacts($rows, $match, $matchValues);
        }

        return ['items' => array_map(fn (array $row): LegacyCustomer|PersonRecord => 'legacy' === $row['origin']
            ? new LegacyCustomer($row['user_id'], '' !== (string) $row['display_name'] ? $row['display_name'] : $row['mailbox'], $row['mailbox'], $row['language_code'], $row['user_state'], (int) $row['version'], ['ROLE_CUSTOMER'] !== json_decode($row['profiles'], true, flags: JSON_THROW_ON_ERROR), $this->time($row['registered']) ?? throw new \LogicException(), $this->time($row['login_date']), $row['issued'])
            : $this->record($row), $rows), 'counts' => $counts];
    }

    public function count(): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM customer');
    }

    public function ids(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM customer ORDER BY id') as $id) {
            yield (string) $id;
        }
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @param array<string, string>      $matchValues
     *
     * @return list<array<string, mixed>>
     */
    private function directoryContacts(array $rows, string $match, array $matchValues): array
    {
        $indexes = [];

        foreach ($rows as $index => $row) {
            if ('record' === $row['origin']) {
                $indexes[$row['id']] = $index;
            }
        }

        if ([] === $indexes) {
            return $rows;
        }
        $params = ['ids' => array_keys($indexes)];
        $types = ['ids' => ArrayParameterType::STRING];

        if ('' !== $match) {
            $people = DirectoryRead::rows($this->db, fn (): array => $this->db->fetchAllAssociative(
                'SELECT sp.customer_id, sp.id AS hit_id, sp.first_name AS hit_first, sp.last_name AS hit_last, sp.email AS hit_email'
                . ' FROM customer_person sp JOIN customer c ON c.id = sp.customer_id'
                . " JOIN customer_number n ON n.origin = 'record' AND n.owner_id = c.id"
                . ' LEFT JOIN customer_contact sc ON sc.customer_id = sp.customer_id AND (sc.person_id = sp.id OR (sc.person_id IS NULL AND sp.id = c.main_person_id))'
                . " WHERE sp.customer_id IN (:ids) AND ($match) ORDER BY CASE WHEN sp.id = c.main_person_id THEN 0 ELSE 1 END, sp.id",
                $params + $matchValues,
                $types + array_fill_keys(array_keys($matchValues), ParameterType::STRING),
            ));

            // A customer or main person match takes precedence over every colleague.
            $remaining = $indexes;

            foreach ($people as $person) {
                $id = $person['customer_id'];

                if (isset($remaining[$id])) {
                    $index = $remaining[$id];
                    unset($remaining[$id]);

                    if ($person['hit_id'] !== $rows[$index]['person_id']) {
                        $rows[$index] += $person;
                    }
                }
            }
        }

        foreach ($indexes as $index) {
            $row = $rows[$index];
            $rows[$index]['directory_contact'] = isset($row['hit_id']) ? $row['hit_email'] : $row[self::ADDRESS];
        }

        $contacts = $this->db->fetchAllAssociative(
            "SELECT customer_id, person_id, value FROM customer_contact WHERE customer_id IN (:ids) AND kind IN ('email', 'phone', 'mobile') ORDER BY created_at, id",
            $params,
            $types,
        );

        foreach ($contacts as $contact) {
            $id = $contact['customer_id'];
            $index = $indexes[$id];

            if (null === $contact['person_id'] || $contact['person_id'] === ($rows[$index]['hit_id'] ?? $rows[$index]['person_id'])) {
                $rows[$index]['directory_contact'] ??= $contact['value'];
            }
        }

        return $rows;
    }

    // All seven interface languages file Å under A. SQLite LOWER leaves uppercase Å intact.
    private function directoryName(string $column): string
    {
        return "REPLACE(REPLACE(REPLACE($column, 'Å', 'a'), 'å', 'a'), 'a\u{030A}', 'a')";
    }

    private function hideUnlessHeld(string $customer, string $except): void
    {
        $colleague = $this->db->fetchOne("SELECT 1 FROM customer_person p JOIN customer_account a ON a.person_id = p.id WHERE p.customer_id = ? AND p.id <> ? AND a.status = 'active'", [$customer, $except], [ParameterType::STRING, ParameterType::STRING]);

        if (false === $colleague) {
            $this->hide(['customer' => 'id', 'customer_address' => 'customer_id', 'customer_contact' => 'person_id IS NULL AND customer_id'], $customer);
        }
    }

    /** Search decoded values, never JSON keys. idx_cust_addr_customer bounds each probe to one book. */
    private function postalText(): string
    {
        $platform = $this->db->getDatabasePlatform();
        $parts = [];

        foreach (array_keys(PostalAddress::LIMITS) as $field) {
            $value = match (true) {
                $platform instanceof PostgreSQLPlatform => "sa.postal->>'$field'",
                $platform instanceof SQLitePlatform     => "json_extract(sa.postal, '$.$field')",
                default                                 => "JSON_VALUE(sa.postal, '$.$field')",
            };
            $parts[] = "COALESCE($value, '')";
            $parts[] = "' '";
        }

        return $platform->getConcatExpression(...$parts);
    }

    private function one(string $query, string $id): ?PersonRecord
    {
        $row = $this->reached(fn (): array|false => $this->db->fetchAssociative($query, [$id], [ParameterType::STRING]));

        return false === $row ? null : $this->record($row);
    }

    private function insert(Person $person): void
    {
        $this->db->insert('customer_person', ['id' => $person->id, 'customer_id' => $person->customerId] + $this->ofPerson($person), self::PERSON_TYPES);
        $this->db->executeStatement('UPDATE customer SET main_person_id = ? WHERE id = ? AND main_person_id IS NULL', [$person->id, $person->customerId], [ParameterType::STRING, ParameterType::STRING]);
    }

    private function store(Person $person, string $customerId): void
    {
        $former = $this->db->fetchOne('SELECT email FROM customer_person WHERE id = ? AND customer_id = ?', [$person->id, $customerId], [ParameterType::STRING, ParameterType::STRING]);

        if (false === $former) {
            throw new \LogicException('The person is not of this customer.');
        }
        $this->db->update('customer_person', $this->ofPerson($person), ['id' => $person->id], self::PERSON_TYPES);

        // Nothing connects this person with the former address from here on, so a block of it stays without naming it
        // (#2827), unless somebody else has the address: a typing error often hits the one of another person (#2848).
        if ($former !== $person->email) {
            $this->forget([$former]);
        }
    }

    /** @param array<string, string> $rows the column that holds the id, by table */
    private function hide(array $rows, string $id): void
    {
        foreach ($rows as $table => $column) {
            $source = 'customer_person' === $table ? 'profile_source' : 'source';
            $this->db->executeStatement('UPDATE ' . $table . ' SET ' . $source . ' = ?, shared_at = NULL WHERE ' . $column . ' = ?', [Source::Staff->value, $id], [ParameterType::STRING, ParameterType::STRING]);
        }
    }

    /** @param list<string> $statements */
    private function delete(array $statements, string $id): void
    {
        foreach ($statements as $statement) {
            $this->db->executeStatement($statement, [$id], [ParameterType::STRING]);
        }
    }

    /**
     * The record is gone, so a block of the address stays without naming it (#2827), unless somebody else has it (#2848).
     *
     * @param array<mixed> $addresses
     */
    private function forget(array $addresses): void
    {
        $this->mails->forgetAddressesWithoutReason(array_values(array_unique(array_filter($addresses, is_string(...)))));
    }

    /**
     * @template T
     *
     * @param \Closure(): T $statements
     *
     * @return T
     */
    private function reached(\Closure $statements): mixed
    {
        try {
            return $statements();
        } catch (UniqueConstraintViolationException $refused) {
            throw new PersonExists(message: $refused->getMessage(), code: $refused->getCode(), previous: $refused);
        } catch (DriverFailure $failure) {
            throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $failure);
        }
    }

    /**
     * Without the main person: that pointer follows the persons (`insert`, `erasePerson`).
     *
     * @return array<string, mixed>
     */
    private function ofCustomer(Customer $customer): array
    {
        return [
            'kind'         => $customer->kind->value,
            'company_name' => $customer->companyName,
            'vat_id'       => $customer->vatId,
            'source'       => $customer->source->value,
            'shared_at'    => $customer->sharedAt,
            'trashed_at'   => $customer->trashedAt,
            'status'       => $customer->status->value,
            'revision'     => $customer->revision,
            'created_at'   => $customer->createdAt,
            'updated_at'   => $customer->updatedAt,
        ];
    }

    /** @return array<string, mixed> */
    private function ofPerson(Person $person): array
    {
        return [
            self::ADDRESS    => $person->email,
            'first_name'     => $person->firstName,
            'last_name'      => $person->lastName,
            'job_function'   => $person->function,
            'locale'         => $person->locale,
            'profile_source' => $person->profileSource->value,
            'shared_at'      => $person->sharedAt,
            'verified_at'    => $person->verifiedAt,
            'created_at'     => $person->createdAt,
            'updated_at'     => $person->updatedAt,
        ];
    }

    /** @param array<string, mixed> $row */
    private function record(array $row): PersonRecord
    {
        $matched = CustomerName::of(null, $row['hit_first'] ?? null, $row['hit_last'] ?? null, $row['hit_email'] ?? null);
        // R-31-116: the row decides whether an account exists. A state this version does not know never makes a guest.
        $state = \in_array($row['account_status'], PersonRecord::STATES, true) ? $row['account_status'] : PersonRecord::UNKNOWN;

        return new PersonRecord(
            new Customer(
                (string) $row['id'],
                CustomerKind::from((string) $row['kind']),
                $row['company_name'],
                $row['vat_id'],
                Source::from((string) $row['source']),
                $this->time($row['shared_at']),
                $row['main_person_id'],
                PersonStatus::from((string) $row['status']),
                $this->time($row['trashed_at']),
                (int) $row['revision'],
                $this->time($row['created_at']) ?? throw new \LogicException('A customer without a creation time.'),
                $this->time($row['updated_at']) ?? throw new \LogicException('A customer without a change time.'),
            ),
            null === $row['person_id'] ? null : $this->somebody($row),
            null === $row['account_id'] ? null : $state,
            $this->time($row['account_last_login_at']),
            $this->time($row['account_invited_at']),
            \is_string($row['account_id']) ? $row['account_id'] : null,
            customerNumber: $row['issued'],
            personCount: (int) ($row['person_count'] ?? 0),
            holder: isset($row['holder_id']) ? [
                'id'          => $row['holder_id'], self::ADDRESS => $row['holder_email'], 'firstName' => $row['holder_first'], 'lastName' => $row['holder_last'],
                'locale'      => $row['holder_locale'], 'function' => $row['holder_function'], 'profileSource' => $row['holder_source'],
                'verifiedAt'  => $this->time($row['holder_verified'])?->format(\DATE_ATOM), 'sharedAt' => $this->time($row['holder_shared'])?->format(\DATE_ATOM),
                'account'     => \in_array($row['holder_status'], PersonRecord::STATES, true) ? $row['holder_status'] : PersonRecord::UNKNOWN,
                'lastLoginAt' => $this->time($row['holder_login'])?->format(\DATE_ATOM), 'invitedAt' => $this->time($row['holder_invited'])?->format(\DATE_ATOM), 'invitationDelivery' => null,
            ] : null,
            matchedPerson: '' === $matched ? null : $matched,
            directoryContact: $row['directory_contact'] ?? null,
        );
    }

    /** @param array<string, mixed> $row the columns of PERSON */
    private function somebody(array $row): Person
    {
        return new Person(
            (string) $row['person_id'],
            (string) $row['person_customer_id'],
            null === $row[self::ADDRESS] ? null : (string) $row[self::ADDRESS],
            $row['first_name'],
            $row['last_name'],
            (string) $row['locale'],
            Source::from((string) $row['profile_source']),
            $this->time($row['person_shared_at']),
            $this->time($row['verified_at']),
            $this->time($row['person_created_at']) ?? throw new \LogicException('A person without a creation time.'),
            $this->time($row['person_updated_at']) ?? throw new \LogicException('A person without a change time.'),
            $this->time($row['held_since']),
            $row['job_function'],
        );
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        $time = $this->db->convertToPHPValue($value, Types::DATETIME_IMMUTABLE);

        return $time instanceof \DateTimeImmutable ? $time : null;
    }
}
