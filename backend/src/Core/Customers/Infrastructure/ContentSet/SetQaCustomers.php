<?php

declare(strict_types=1);

namespace App\Core\Customers\Infrastructure\ContentSet;

use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Shared\Application\ContentSetSection;
use App\Core\Shared\Application\SetData;

/**
 * The customers of the QA volume (issue 2868): 2,000 of them, each made from its number alone, so every load plans the
 * same rows. Half are companies, one in five companies has no person and one in five has three, one customer in 25 is in the trash, and contact
 * details and addresses come in every count from none to three and two. They are there for the list, its search and
 * its order with more than a page of customers.
 *
 * None has an account: the QA volume builds its sections with the entity manager alone, where the port of the customer
 * area is not there, and a load must not depend on how it was built.
 *
 * @phpstan-import-type Entry from ContentSetSection
 * @phpstan-import-type Row from SetCustomers
 * @phpstan-import-type Contact from SetCustomers
 * @phpstan-import-type Place from SetCustomers
 */
final readonly class SetQaCustomers implements SetData
{
    public const string KIND = 'customer';

    public const int COUNT = 2000;

    private const array WORDS = ['Nordlicht', 'Uferkrone', 'Mohnwiese', 'Hopfenlaube', 'Fadenheft', 'Elbkiesel', 'Lesegarten', 'Speichenhof', 'Erlenbroich', 'Limmatbogen'];

    private const array TRADES = ['Werkstatt', 'Praxis', 'Handel', 'Atelier', 'Kanzlei', 'Gartenbau', 'Software', 'Bäckerei'];

    private const array FORMS = ['GmbH', 'GmbH & Co. KG', 'GbR', 'e. K.', 'UG (haftungsbeschränkt)', 'Sp. z o.o.', 'SARL', 'B.V.', 'S.r.l.', 'S.L.'];

    private const array FIRST_NAMES = ['Ada', 'Bruno', 'Clara', 'Deniz', 'Élodie', 'Fabio', 'Greta', 'Henrik', 'Inés', 'Jannik', 'Katarzyna', 'Łukasz', 'Mara', 'Noor', 'Olin', 'Paula'];

    private const array LAST_NAMES = ['Varenkamp', 'Wintermoor', 'Ellerbruch', 'Zollernfeld', 'Nordholtz', 'Sandforth', 'Mühlenkord', 'Brelling', 'Ferndahl', 'Brüggenhorst', 'Quandelbach', 'Wesselborn', 'Żółtowska'];

    /** Street, postal code, town and country: one real town for each country of the customer base. */
    private const array TOWNS = [
        ['Hauptstraße', '50667', 'Köln', 'DE'],
        ['Bahnhofstraße', '41539', 'Dormagen', 'DE'],
        ['Linzer Gasse', '5020', 'Salzburg', 'AT'],
        ['Josefstrasse', '8005', 'Zürich', 'CH'],
        ['ul. Długa', '31-147', 'Kraków', 'PL'],
        ['rue Pasteur', '69007', 'Lyon', 'FR'],
        ['Biltstraat', '3572 AP', 'Utrecht', 'NL'],
        ['Via Dante', '39100', 'Bolzano', 'IT'],
        ['Calle Mayor', '28013', 'Madrid', 'ES'],
    ];

    /** @param list<Entry> $rows */
    public function __construct(private array $rows)
    {
    }

    /**
     * @param list<string>                                                                       $locales
     * @param \Closure(string, string, array<string, string>, array<string, string>, int): Entry $entry
     * @param \Closure(string, int): string                                                      $address
     *
     * @return list<Entry>
     */
    public static function inventory(array $locales, \Closure $entry, \Closure $address): array
    {
        $rows = [];

        for ($n = 1; $n <= self::COUNT; ++$n) {
            $company = 0 === $n % 2;
            // Every fifth company has no person, so its entry has no address.
            $rows[] = $entry(self::KIND, (string) $n, [
                'kind'   => $company ? 'company' : 'person',
                'locale' => $locales[$n % \count($locales)],
                'status' => 0 === $n % 25 ? 'trash' : 'active',
            ] + ($company && 0 === $n % 10 ? [] : ['address' => $address(self::KIND, $n)]), [], 86400 * self::days($n));
        }

        return $rows;
    }

    /** @return list<Row> the entries in the form of the file of a set, so one loader writes both */
    public function customers(): array
    {
        $customers = [];

        foreach ($this->rows as $entry) {
            $n = (int) substr($entry['key'], (int) strrpos($entry['key'], ':') + 1);
            $company = 'company' === $entry['data']['kind'];
            $number = \sprintf('%04d', $n);
            $entered = 0 === $n % 3 ? 'customer' : 'staff';
            $shared = 'staff' === $entered && 0 === $n % 2;
            $address = $entry['data']['address'] ?? '';
            $customers[] = [
                'id'             => (string) $n,
                'kind'           => $company ? 'company' : 'person',
                'companyName'    => $company ? '[QA] ' . self::WORDS[$n % 10] . ' ' . self::TRADES[intdiv($n, 10) % 8] . ' ' . $number . ' ' . self::FORMS[intdiv($n, 2) % 10] : null,
                'vatId'          => $company && 0 === $n % 4 ? $this->vatId($n) : null,
                'entered'        => $entered,
                'shared'         => $company && $shared,
                'daysAgo'        => self::days($n),
                'trashedDaysAgo' => 'trash' === $entry['data']['status'] ? intdiv(self::days($n), 2) : null,
                'persons'        => '' === $address ? [] : [[
                    'id'                 => '0',
                    'function'           => $company ? 'Vertrieb' : null,
                    PersonInput::ADDRESS => $address,
                    'firstName'          => 0 === $n % 97 ? null : self::FIRST_NAMES[$n % 16],
                    'lastName'           => 0 === $n % 97 ? null : '[QA] ' . self::LAST_NAMES[$n % 13] . ' ' . $number,
                    'locale'             => $entry['data']['locale'],
                    'entered'            => $entered,
                    'shared'             => $shared,
                    'account'            => null,
                    'contacts'           => [],
                ], ...($company && 4 === $n % 10 ? array_map(static fn (string $job, int $index): array => [
                    'id'                 => (string) $index,
                    'function'           => $job,
                    PersonInput::ADDRESS => null,
                    'firstName'          => self::FIRST_NAMES[($n + $index) % 16],
                    'lastName'           => '[QA] ' . self::LAST_NAMES[($n + $index) % 13] . ' ' . $number,
                    'locale'             => $entry['data']['locale'],
                    'entered'            => 'staff',
                    'shared'             => false,
                    'account'            => null,
                    'contacts'           => [],
                ], ['Einkauf', 'Buchhaltung'], [1, 2]) : [])],
                'contacts'  => $this->contacts($n, $entered, $shared),
                'addresses' => $this->addresses($n, $entered, $shared),
            ];
        }

        return $customers;
    }

    /** Inside the three weeks before the load, like every row of the QA volume. */
    private static function days(int $n): int
    {
        return 1 + $n % 20;
    }

    /**
     * No, one, two or three contact details, every kind in turn, from the ranges reserved for film and television.
     *
     * @param 'staff'|'customer' $entered
     *
     * @return list<Contact>
     */
    private function contacts(int $n, string $entered, bool $shared): array
    {
        $values = [
            [ContactKind::Phone->value, '+49 221 4710 ' . \sprintf('%03d', $n % 1000), 'Büro'],
            [ContactKind::Mobile->value, '+49 171 39200 ' . \sprintf('%02d', $n % 100), null],
            [ContactKind::Email->value, 'qa-volume-v1-office-' . $n . '@example.invalid', 'Rechnungen'],
            [ContactKind::Fax->value, '+49 30 23125 ' . \sprintf('%03d', $n % 1000), null],
        ];
        $contacts = [];

        for ($i = 0; $i < $n % 4; ++$i) {
            [$kind, $value, $label] = $values[($n + $i) % 4];
            $contacts[] = ['kind' => $kind, 'value' => $value, 'label' => $label, 'entered' => $entered, 'shared' => $shared];
        }

        return $contacts;
    }

    /**
     * No, one or two addresses; the second is the delivery address, often in another country.
     *
     * @param 'staff'|'customer' $entered
     *
     * @return list<Place>
     */
    private function addresses(int $n, string $entered, bool $shared): array
    {
        $addresses = [];

        for ($i = 0; $i < $n % 3; ++$i) {
            [$street, $code, $city, $country] = self::TOWNS[($n + 4 * $i) % 9];
            $addresses[] = [
                'id'         => (string) $i,
                'postal'     => ['lastName' => '[QA] ' . self::LAST_NAMES[$n % 13], 'street' => $street . ' ' . (1 + $n % 180), 'postalCode' => $code, 'city' => $city, 'country' => $country],
                'entered'    => $entered,
                'shared'     => $shared,
                'defaultFor' => $this->roles($n, $i),
            ];
        }

        return $addresses;
    }

    /**
     * The first address is the billing address, and the delivery address too unless a second one follows.
     *
     * @return list<'billing'|'shipping'>
     */
    private function roles(int $n, int $position): array
    {
        if ($position > 0) {
            return ['shipping'];
        }

        return 2 === $n % 3 ? ['billing'] : ['billing', 'shipping'];
    }

    /** A German VAT id of the right form whose check digit is wrong, so it is nobody's. */
    private function vatId(int $n): string
    {
        $body = (string) (10000000 + $n);
        $product = 10;

        foreach (str_split($body) as $digit) {
            $sum = ((int) $digit + $product) % 10;
            $product = 2 * (0 === $sum ? 10 : $sum) % 11;
        }

        return 'DE' . $body . ((11 - $product) % 10 + 1) % 10;
    }
}
