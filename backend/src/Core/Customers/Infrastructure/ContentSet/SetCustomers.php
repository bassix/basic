<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\ContentSet;

use App\Core\Customers\Application\Person\ContactInput;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\PersonBook;
use App\Core\Customers\Domain\Person\PostalAddress;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\SetData;
use App\Core\Shared\Application\SetJson;
use App\Core\Shared\Application\SiteLanguages;

/**
 * The customers of a content set as `customers.json` names them (issue 2868), and the registrations beside them. The
 * file is read without the database: the form of every entry, and for kind, company, VAT id and persons the rules staff
 * input goes through (`PersonInput`). A mistake names the entry and the field, never the value.
 *
 * Times are whole days before the load. An address is one that reaches nobody: under `example.org`, `example.com`,
 * `example.net`, `example.invalid` or a name that ends in `.example`.
 *
 * @phpstan-type Contact array{kind: string, value: string, label: ?string, entered: 'staff'|'customer', shared: bool}
 * @phpstan-type Account array{state: 'invited'|'active'|'deactivated', from: 'invited'|'active'|null, mail: 'accepted'|'failed', daysAgo: int, acceptedDaysAgo: ?int, lastLoginDaysAgo: ?int}
 * @phpstan-type Somebody array{id: string, function: ?string, email: ?string, firstName: ?string, lastName: ?string, locale: string, entered: 'staff'|'customer', shared: bool, account: ?Account, contacts: list<Contact>}
 * @phpstan-type Place array{id: string, postal: array<array-key, mixed>, entered: 'staff'|'customer', shared: bool, defaultFor: list<'billing'|'shipping'>}
 * @phpstan-type Row array{id: string, kind: 'person'|'company', companyName: ?string, vatId: ?string, entered: 'staff'|'customer', shared: bool, daysAgo: int, trashedDaysAgo: ?int, persons: list<Somebody>, contacts: list<Contact>, addresses: list<Place>}
 * @phpstan-type SignUp array{id: string, email: string, firstName: ?string, lastName: ?string, locale: string, state: 'pending'|'expired'|'trash', daysAgo: int}
 */
final readonly class SetCustomers implements SetData
{
    public const string FILE = 'customers.json';

    private const int CUSTOMERS = 1000;

    private const int REGISTRATIONS = 200;

    private const int PERSONS = Person::LIMIT;

    private const int DAYS = 3650;

    private const string ADDRESS = '/^[a-z0-9][a-z0-9._+-]{0,63}@(?:example\.(?:org|com|net|invalid)|(?:[a-z0-9-]{1,63}\.){1,3}example)$/D';

    private const array ENTERED = ['staff', 'customer'];

    /**
     * @param list<Row>    $customers
     * @param list<SignUp> $registrations
     */
    private function __construct(public array $customers = [], public array $registrations = [])
    {
    }

    public static function read(string $directory): self
    {
        $file = $directory . '/' . self::FILE;

        if (!is_file($file)) {
            return new self();
        }

        $root = SetJson::decode((string) file_get_contents($file), self::FILE, 12);

        if (!$root instanceof \stdClass) {
            self::fail('the file', 'its root is an object with the members `customers` and `registrations`');
        }
        $data = get_object_vars($root);
        self::only($data, ['customers', 'registrations'], 'the file');
        $input = new PersonInput(new SiteLanguages());
        $customers = [];
        $addresses = [];

        foreach (self::rows($data, 'customers', 'the file', self::CUSTOMERS) as $number => $row) {
            $customer = self::customer($row, self::entry('customer', $number, $row, $customers), $input);
            $customers[$customer['id']] = $customer;

            foreach ($customer['persons'] as $position => $person) {
                $address = $person[PersonInput::ADDRESS];

                if (null === $address) {
                    continue;
                }

                if (isset($addresses[$address])) {
                    self::fail(self::entry('customer', $number, $row), 'persons[' . $position . '].email is the address of another person of the set');
                }
                $addresses[$address] = true;
            }
        }
        $registrations = [];

        foreach (self::rows($data, 'registrations', 'the file', self::REGISTRATIONS) as $number => $row) {
            $where = self::entry('registration', $number, $row, $registrations);
            $registration = self::registration($row, $where);

            if (isset($addresses[$registration[PersonInput::ADDRESS]])) {
                self::fail($where, 'email is the address of a person or of another registration of the set');
            }
            $addresses[$registration[PersonInput::ADDRESS]] = true;
            $registrations[$registration['id']] = $registration;
        }

        return new self(array_values($customers), array_values($registrations));
    }

    public function isEmpty(): bool
    {
        return [] === $this->customers && [] === $this->registrations;
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return Row
     */
    private static function customer(array $row, string $where, PersonInput $input): array
    {
        self::only($row, ['id', 'kind', 'companyName', 'vatId', 'entered', 'shared', 'daysAgo', 'trashedDaysAgo', 'persons', 'contacts', 'addresses'], $where);
        $persons = [];
        $keys = [];

        foreach (self::rows($row, 'persons', $where, self::PERSONS) as $position => $fields) {
            $person = self::person($fields, $where, 'persons[' . $position . ']', (string) $position);

            if (isset($keys[$person['id']])) {
                self::fail($where, 'persons[' . $position . '].id is there twice');
            }
            $keys[$person['id']] = true;
            $persons[] = $person;
        }
        $kind = self::choice($row, 'kind', $where, PersonInput::KINDS);

        if ('person' === $kind && 1 !== \count($persons)) {
            self::fail($where, 'persons: a private customer has exactly one person');
        }

        // Each person by the rules of the administration, so that a refusal names the person; then the customer as a whole.
        foreach ($persons as $position => $person) {
            $checked = self::accepted($where, 'persons[' . $position . '].', static fn (): array => $input->person(self::named($person), 'company' === $kind || null !== $person['lastName']));

            if ($checked[PersonInput::ADDRESS] !== $person[PersonInput::ADDRESS]) {
                self::fail($where, 'persons[' . $position . '].email is not in its stored form');
            }
            $persons[$position] = ['function' => $checked['function'] ?? null, 'firstName' => $checked['firstName'], 'lastName' => $checked['lastName']] + $person;
        }
        $company = self::accepted($where, '', static fn (): array => $input->forCreate(array_filter([
            'kind'            => $kind,
            'companyName'     => $row['companyName'] ?? null,
            'vatId'           => $row['vatId'] ?? null,
            PersonInput::MAIN => [] === $persons ? null : self::named($persons[0]),
        ], static fn (mixed $value): bool => null !== $value)));
        $entered = self::choice($row, 'entered', $where, self::ENTERED, 'staff');
        $shared = self::flag($row, 'shared', $where);

        if ('person' === $kind && \array_key_exists('entered', $row)) {
            self::fail($where, 'entered speaks of a company; a private customer takes it from its person');
        }

        if ($shared && ('person' === $kind || 'customer' === $entered)) {
            self::fail($where, 'person' === $kind ? 'shared speaks of a company; a private customer takes it from its person' : 'shared: what the customer entered needs no sharing');
        }
        $daysAgo = self::days($row, 'daysAgo', $where) ?? self::fail($where, 'daysAgo is missing');
        $trashed = self::days($row, 'trashedDaysAgo', $where);
        $contacts = self::contacts($row, $where, '');

        foreach ($persons as $position => $person) {
            $account = $person['account'];

            if (null !== $account && count($persons) > 1) {
                self::fail($where, 'persons[' . $position . '].account: a company with several persons cannot open an account');
            }

            if (null !== $account && null === $person[PersonInput::ADDRESS]) {
                self::fail($where, 'persons[' . $position . '].account: a person without an address has no account');
            }

            if (null !== $account && $account['daysAgo'] > $daysAgo) {
                self::fail($where, 'persons[' . $position . '].account.daysAgo is before daysAgo of the customer');
            }

            if (null !== $account && null !== $trashed && 'invited' === $account['state']) {
                self::fail($where, 'persons[' . $position . '].account.state: a customer in the trash has no open invitation');
            }
        }

        if (null !== $trashed && $trashed > $daysAgo) {
            self::fail($where, 'trashedDaysAgo is before daysAgo');
        }

        if (\count($contacts) + array_sum(array_map(static fn (array $person): int => \count($person['contacts']), $persons)) > ContactDetail::LIMIT) {
            self::fail($where, 'contacts: a customer has at most ' . ContactDetail::LIMIT);
        }

        return [
            'id'             => self::key($row, $where),
            'kind'           => $company['kind']->value,
            'companyName'    => $company['companyName'],
            'vatId'          => $company['vatId'],
            'entered'        => $entered,
            'shared'         => $shared,
            'daysAgo'        => $daysAgo,
            'trashedDaysAgo' => $trashed,
            'persons'        => $persons,
            'contacts'       => $contacts,
            'addresses'      => self::addresses($row, $where),
        ];
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return Somebody
     */
    private static function person(array $row, string $where, string $path, string $position): array
    {
        self::only($row, ['id', PersonInput::ADDRESS, 'firstName', 'lastName', 'function', 'locale', 'entered', 'shared', 'account', 'contacts'], $where, $path . '.');
        $entered = self::choice($row, 'entered', $where, self::ENTERED, 'staff', $path . '.');
        $shared = self::flag($row, 'shared', $where, $path . '.');

        if ($shared && 'customer' === $entered) {
            self::fail($where, $path . '.shared: what the person entered needs no sharing');
        }
        $account = $row['account'] ?? null;

        if (null !== $account && !$account instanceof \stdClass) {
            self::fail($where, $path . '.account is not an object');
        }

        return [
            'id'                 => \array_key_exists('id', $row) ? self::key($row, $where, $path . '.') : $position,
            PersonInput::ADDRESS => \array_key_exists(PersonInput::ADDRESS, $row) ? self::address($row, PersonInput::ADDRESS, $where, $path . '.') : null,
            'firstName'          => self::text($row, 'firstName', $where, Person::NAME_MAX, $path . '.'),
            'function'           => self::text($row, 'function', $where, Person::NAME_MAX, $path . '.'),
            'lastName'           => self::text($row, 'lastName', $where, Person::NAME_MAX, $path . '.'),
            'locale'             => self::choice($row, 'locale', $where, Person::LOCALES, null, $path . '.'),
            'entered'            => $entered,
            'shared'             => $shared,
            'account'            => $account instanceof \stdClass ? self::account(get_object_vars($account), $where, $path . '.account.') : null,
            'contacts'           => self::contacts($row, $where, $path . '.'),
        ];
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return Account
     */
    private static function account(array $row, string $where, string $path): array
    {
        self::only($row, ['state', 'from', 'mail', 'daysAgo', 'acceptedDaysAgo', 'lastLoginDaysAgo'], $where, $path);
        $state = self::choice($row, 'state', $where, ['invited', 'active', 'deactivated'], null, $path);
        $from = 'deactivated' === $state ? self::choice($row, 'from', $where, ['invited', 'active'], null, $path) : null;
        $open = 'invited' === $state || 'invited' === $from;
        $daysAgo = self::days($row, 'daysAgo', $where, $path) ?? self::fail($where, $path . 'daysAgo is missing');
        $accepted = self::days($row, 'acceptedDaysAgo', $where, $path);
        $login = self::days($row, 'lastLoginDaysAgo', $where, $path);

        if (null === $from && \array_key_exists('from', $row)) {
            self::fail($where, $path . 'from belongs to a deactivated account');
        }

        if (!$open && \array_key_exists('mail', $row)) {
            self::fail($where, $path . 'mail belongs to an invitation nobody accepted');
        }

        foreach (['acceptedDaysAgo' => $accepted, 'lastLoginDaysAgo' => $login] as $member => $days) {
            if ($open && null !== $days) {
                self::fail($where, $path . $member . ' belongs to an account that was active');
            }
        }

        if (($accepted ?? $daysAgo) > $daysAgo) {
            self::fail($where, $path . 'acceptedDaysAgo is before daysAgo');
        }

        if (($login ?? 0) > ($accepted ?? $daysAgo)) {
            self::fail($where, $path . 'lastLoginDaysAgo is before ' . (null === $accepted ? 'daysAgo' : 'acceptedDaysAgo'));
        }

        return [
            'state'            => $state,
            'from'             => $from,
            'mail'             => self::choice($row, 'mail', $where, ['accepted', 'failed'], 'accepted', $path),
            'daysAgo'          => $daysAgo,
            'acceptedDaysAgo'  => $accepted,
            'lastLoginDaysAgo' => $login,
        ];
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return list<Contact>
     */
    private static function contacts(array $row, string $where, string $path): array
    {
        $contacts = [];

        foreach (self::rows($row, 'contacts', $where, ContactDetail::LIMIT, $path) as $position => $fields) {
            $at = $path . 'contacts[' . $position . '].';
            self::only($fields, ['kind', 'value', 'label', 'entered', 'shared'], $where, $at);
            $kind = self::choice($fields, 'kind', $where, array_column(ContactKind::cases(), 'value'), null, $at);
            $entered = self::choice($fields, 'entered', $where, self::ENTERED, 'staff', $at);
            $shared = self::flag($fields, 'shared', $where, $at);

            if ($shared && 'customer' === $entered) {
                self::fail($where, $at . 'shared: what the customer entered needs no sharing');
            }

            if (ContactKind::Email->value === $kind) {
                self::address($fields, 'value', $where, $at);
            }
            $detail = self::accepted($where, $at, static fn (): array => ContactInput::detail(array_intersect_key($fields, ['kind' => true, 'value' => true, 'label' => true])));
            $contacts[] = ['kind' => $detail['kind']->value, 'value' => $detail['value'], 'label' => $detail['label'], 'entered' => $entered, 'shared' => $shared];
        }

        return $contacts;
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return list<Place>
     */
    private static function addresses(array $row, string $where): array
    {
        $addresses = [];
        $defaults = [];

        foreach (self::rows($row, 'addresses', $where, PersonBook::LIMIT) as $position => $fields) {
            $at = 'addresses[' . $position . '].';
            self::only($fields, ['id', 'entered', 'shared', 'defaultFor', ...array_keys(PostalAddress::LIMITS)], $where, $at);
            $key = self::key($fields, $where, $at);
            $entered = self::choice($fields, 'entered', $where, self::ENTERED, 'staff', $at);
            $shared = self::flag($fields, 'shared', $where, $at);
            $named = \array_key_exists('defaultFor', $fields) ? $fields['defaultFor'] : [];
            $for = array_values(array_filter(PersonBook::ROLES, static fn (string $role): bool => \is_array($named) && \in_array($role, $named, true)));

            if (isset($addresses[$key])) {
                self::fail($where, $at . 'id is there twice');
            }

            if ($shared && 'customer' === $entered) {
                self::fail($where, $at . 'shared: what the customer entered needs no sharing');
            }

            // A role that is named twice or is none leaves the two lists with different lengths.
            if (!\is_array($named) || \count($named) !== \count($for) || [] !== array_intersect($for, $defaults)) {
                self::fail($where, $at . 'defaultFor: a list of `billing`, `shipping` or both, each once for a customer');
            }
            $defaults = [...$defaults, ...$for];
            $addresses[$key] = ['id' => $key, 'postal' => array_intersect_key($fields, PostalAddress::LIMITS), 'entered' => $entered, 'shared' => $shared, 'defaultFor' => $for];
        }

        return array_values($addresses);
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return SignUp
     */
    private static function registration(array $row, string $where): array
    {
        self::only($row, ['id', PersonInput::ADDRESS, 'firstName', 'lastName', 'locale', 'state', 'daysAgo'], $where);

        return [
            'id'                 => self::key($row, $where),
            PersonInput::ADDRESS => self::address($row, PersonInput::ADDRESS, $where),
            'firstName'          => self::text($row, 'firstName', $where, Person::NAME_MAX),
            'lastName'           => self::text($row, 'lastName', $where, Person::NAME_MAX),
            'locale'             => self::choice($row, 'locale', $where, Person::LOCALES),
            'state'              => self::choice($row, 'state', $where, ['pending', 'expired', 'trash']),
            'daysAgo'            => self::days($row, 'daysAgo', $where) ?? self::fail($where, 'daysAgo is missing'),
        ];
    }

    /**
     * What `PersonInput` made of the values; its refusal names the field.
     *
     * @template T of array
     *
     * @param \Closure(): T $checked
     *
     * @return T
     */
    private static function accepted(string $where, string $path, \Closure $checked): array
    {
        try {
            return $checked();
        } catch (Rejected $refused) {
            $violation = $refused->violations[0] ?? ['field' => 'kind', 'code' => 'invalid'];
            self::fail($where, $path . ($violation['field'] ?? '') . ' (' . ($violation['code'] ?? 'invalid') . ')');
        }
    }

    /**
     * @param Somebody $person
     *
     * @return array<string, string>
     */
    private static function named(array $person): array
    {
        return array_filter([PersonInput::ADDRESS => $person[PersonInput::ADDRESS], 'firstName' => $person['firstName'], 'lastName' => $person['lastName'], 'function' => $person['function'], 'locale' => $person['locale']], is_string(...));
    }

    /**
     * @param array<array-key, mixed> $row
     * @param array<string, mixed>    $seen entries by id
     */
    private static function entry(string $kind, int $number, array $row, array $seen = []): string
    {
        $id = $row['id'] ?? null;
        $named = \is_string($id) && 1 === preg_match('/^[a-z0-9-]{1,60}$/D', $id);
        $where = $kind . ' ' . ($number + 1) . ($named ? ' "' . $id . '"' : '');

        if ($named && isset($seen[$id])) {
            self::fail($where, 'id is there twice');
        }

        return $where;
    }

    /** @param array<array-key, mixed> $row */
    private static function key(array $row, string $where, string $path = ''): string
    {
        $id = $row['id'] ?? null;

        return \is_string($id) && 1 === preg_match('/^[a-z0-9-]{1,60}$/D', $id) ? $id : self::fail($where, $path . 'id: small letters, digits and hyphens, at most 60');
    }

    /** @param array<array-key, mixed> $row */
    private static function address(array $row, string $field, string $where, string $path = ''): string
    {
        $value = $row[$field] ?? null;

        return \is_string($value) && 1 === preg_match(self::ADDRESS, $value) && PersonInput::normalizedAddress($value) === $value
            ? $value
            : self::fail($where, $path . $field . ': an address in small letters under example.org, example.com, example.net, example.invalid or a name that ends in .example');
    }

    /** @param array<array-key, mixed> $row */
    private static function text(array $row, string $field, string $where, int $max, string $path = ''): ?string
    {
        $value = $row[$field] ?? null;

        if (null === $value) {
            return null;
        }

        $violations = [];
        $name = PersonInput::text($field, $value, $max, $violations);

        return null !== $name && \is_string($value) && mb_trim($value) === $value && mb_strlen($value) <= $max && 1 !== preg_match('/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u', $value)
            ? $name
            : self::fail($where, $path . $field . ': text without a space at its ends, at most ' . $max . ' characters');
    }

    /** @param array<array-key, mixed> $row */
    private static function days(array $row, string $field, string $where, string $path = ''): ?int
    {
        $value = $row[$field] ?? null;

        if (null === $value) {
            return null;
        }

        return \is_int($value) && $value >= 0 && $value <= self::DAYS ? $value : self::fail($where, $path . $field . ': whole days from 0 to ' . self::DAYS);
    }

    /** @param array<array-key, mixed> $row */
    private static function flag(array $row, string $field, string $where, string $path = ''): bool
    {
        $value = $row[$field] ?? false;

        return \is_bool($value) ? $value : self::fail($where, $path . $field . ' is true or false');
    }

    /**
     * @template T of string
     *
     * @param array<array-key, mixed> $row
     * @param list<T>                 $allowed
     * @param ?T                      $default
     *
     * @return T
     */
    private static function choice(array $row, string $field, string $where, array $allowed, ?string $default = null, string $path = ''): string
    {
        $value = $row[$field] ?? $default;

        foreach ($allowed as $one) {
            if ($one === $value) {
                return $one;
            }
        }
        self::fail($where, $path . $field . ' is one of: ' . implode(', ', $allowed));
    }

    /**
     * @param array<array-key, mixed> $row
     *
     * @return list<array<array-key, mixed>>
     */
    private static function rows(array $row, string $field, string $where, int $max, string $path = ''): array
    {
        if (!\array_key_exists($field, $row)) {
            return [];
        }
        $entries = $row[$field];

        if (!\is_array($entries) || !array_is_list($entries) || \count($entries) > $max) {
            self::fail($where, $path . $field . ': a list of at most ' . $max . ' objects');
        }
        $rows = [];

        foreach ($entries as $index => $entry) {
            $rows[] = $entry instanceof \stdClass ? get_object_vars($entry) : self::fail($where, $path . $field . '[' . $index . '] is not an object');
        }

        return $rows;
    }

    /**
     * @param array<array-key, mixed> $row
     * @param list<string>            $allowed
     */
    private static function only(array $row, array $allowed, string $where, string $path = ''): void
    {
        $unknown = array_diff(array_map(strval(...), array_keys($row)), $allowed);

        if ([] !== $unknown) {
            // The name of a member is written by the author of the set and can be anything: its length is bounded.
            self::fail($where, $path . mb_substr(reset($unknown), 0, 40) . ' is not a member of this entry');
        }
    }

    private static function fail(string $where, string $what): never
    {
        throw new \InvalidArgumentException('Invalid ' . self::FILE . ': ' . $where . ', ' . $what . '.');
    }
}
