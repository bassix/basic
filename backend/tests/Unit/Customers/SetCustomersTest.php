<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Infrastructure\ContentSet\SetCustomers;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

/** `customers.json` of a content set (issue 2868): what the reader refuses, and what the demo set promises. */
#[Group('critical')]
final class SetCustomersTest extends TestCase
{
    private const string AGENCY = __DIR__ . '/../../../../fixtures/demo/web-agency';

    /**
     * The numbers reserved for film and television, by the country: Germany has them for Berlin, Frankfurt, Hamburg, Cologne,
     * Munich and for mobile numbers, France for the south-east and for mobile numbers. A number of such a country is one of
     * them, whatever town its customer lives in.
     */
    private const array RESERVED = [
        '+49' => '/^\+49 (?:(?:30 23125|69 90009|40 66969|221 4710|89 99998) \d{3}|(?:171 39200|176 040690) \d{2})$/D',
        '+33' => '/^\+33 (?:4 65 71|6 39 98) \d{2} \d{2}$/D',
    ];

    /** The countries of the set without such a range. A country that is in neither list has no number in the set. */
    private const array NO_RANGE = ['+31', '+34', '+39', '+41', '+43', '+48'];

    /** For a country without a range a number nobody has: its subscriber part begins with 000 (review of issue 2868, round 2: never for a country that has a range). */
    private const string IMPOSSIBLE = '/^\+\d{2} \d{1,4} 000 \d{2,3}(?: \d{2})?$/D';

    private string $directory = '';

    protected function tearDown(): void
    {
        if ('' !== $this->directory) {
            new Filesystem()->remove($this->directory);
        }
    }

    public function testSurnameAloneIsEnoughForAPrivateCustomer(): void
    {
        $set = $this->read(['customers' => [['id' => 'call', 'kind' => 'person', 'daysAgo' => 1, 'persons' => [['lastName' => 'Late', 'locale' => 'en']]]]]);
        self::assertSame('Late', $set->customers[0]['persons'][0]['lastName']);
        self::assertNull($set->customers[0]['persons'][0]['email']);
    }

    public function testTelephoneSeparatorsUseTheSameSpacesAsTheAddressBook(): void
    {
        $set = $this->read(['customers' => [['id' => 'call', 'kind' => 'company', 'companyName' => 'Office', 'daysAgo' => 1, 'contacts' => [['kind' => 'phone', 'value' => '030/98.234']]]]]);
        self::assertSame('030 98 234', $set->customers[0]['contacts'][0]['value']);
    }

    public function testASetWithoutTheFileBringsNoCustomers(): void
    {
        self::assertTrue(SetCustomers::read(__DIR__)->isEmpty());
    }

    /**
     * @param array<string, mixed> $customer what differs from a private customer that is right
     */
    #[DataProvider('mistakes')]
    public function testAMistakeNamesTheEntryAndTheFieldAndNeverTheValue(array $customer, string $message, string $value = ''): void
    {
        $right = ['id' => 'right', 'kind' => 'person', 'daysAgo' => 10, 'persons' => [['email' => 'right@example.org', 'firstName' => 'Ada', 'locale' => 'en']]];
        $registrations = $customer['registrations'] ?? [];
        unset($customer['registrations']);

        try {
            $this->read(['customers' => [$right, $customer + ['id' => 'wrong', 'kind' => 'person', 'daysAgo' => 10, 'persons' => [['email' => 'wrong@example.org', 'locale' => 'en']]]], 'registrations' => $registrations]);
            self::fail('The mistake was read.');
        } catch (\InvalidArgumentException $refused) {
            self::assertSame('Invalid customers.json: ' . $message . '.', $refused->getMessage());

            if ('' !== $value) {
                self::assertStringNotContainsString($value, $refused->getMessage());
            }
        }
    }

    /**
     * A slip in the shape of the file is a mistake and never "no customers": an overwrite would take every customer of
     * the set away after it (issue 2868, review round 1).
     */
    #[DataProvider('shapes')]
    public function testAFileOfAnotherShapeIsRefusedAndNeverReadAsEmpty(string $json, string $message): void
    {
        $this->directory = sys_get_temp_dir() . '/set-customers-' . bin2hex(random_bytes(6));
        new Filesystem()->dumpFile($this->directory . '/' . SetCustomers::FILE, $json);

        try {
            SetCustomers::read($this->directory);
            self::fail('The file was read.');
        } catch (\InvalidArgumentException $refused) {
            self::assertSame('Invalid customers.json: ' . $message . '.', $refused->getMessage());
        }
    }

    /** @return iterable<string, array{0: string, 1: string}> */
    public static function shapes(): iterable
    {
        $root = 'the file, its root is an object with the members `customers` and `registrations`';
        $one = static fn (string $member): string => '{"customers":[{"id":"one","kind":"person","daysAgo":1,"persons":[{"email":"one@example.org","locale":"en"}],' . $member . '}]}';

        yield 'a list at the root' => ['[]', $root];

        yield 'a list of customers at the root' => ['[{"id":"one"}]', $root];

        yield 'null at the root' => ['null', $root];

        yield 'a text at the root' => ['"customers"', $root];

        yield 'a file that is cut off' => ['{"customers":[', 'the file, invalid JSON'];

        yield 'null in the place of the customers' => ['{"customers":null}', 'the file, customers: a list of at most 1000 objects'];

        yield 'an object in the place of the customers' => ['{"customers":{}}', 'the file, customers: a list of at most 1000 objects'];

        yield 'a customer that is a list' => ['{"customers":[[]]}', 'the file, customers[0] is not an object'];

        yield 'a text after a customer that is right' => ['{"customers":[{"id":"one","kind":"person","daysAgo":1,"persons":[{"email":"one@example.org","locale":"en"}]},"two"]}', 'the file, customers[1] is not an object'];

        yield 'null in the list of the registrations' => ['{"customers":[],"registrations":[null]}', 'the file, registrations[0] is not an object'];

        yield 'a text in the list of the persons' => ['{"customers":[{"id":"one","kind":"company","companyName":"Example GmbH","daysAgo":1,"persons":[{"lastName":"First","locale":"en"},"second"]}]}', 'customer 1 "one", persons[1] is not an object'];

        yield 'a number in the list of the contact details of a person' => ['{"customers":[{"id":"one","kind":"person","daysAgo":1,"persons":[{"email":"one@example.org","locale":"en","contacts":[7]}]}]}', 'customer 1 "one", persons[0].contacts[0] is not an object'];

        yield 'a list in the list of the addresses' => [$one('"addresses":[{"id":"home"},[]]'), 'customer 1 "one", addresses[1] is not an object'];

        yield 'null in the place of the registrations' => ['{"customers":[],"registrations":null}', 'the file, registrations: a list of at most 200 objects'];

        yield 'null in the place of the persons' => ['{"customers":[{"id":"one","kind":"company","companyName":"Example GmbH","daysAgo":1,"persons":null}]}', 'customer 1 "one", persons: a list of at most 50 objects'];

        yield 'an object in the place of the contact details' => [$one('"contacts":{}'), 'customer 1 "one", contacts: a list of at most 100 objects'];

        yield 'null in the place of the addresses' => [$one('"addresses":null'), 'customer 1 "one", addresses: a list of at most 50 objects'];

        yield 'null in the place of the defaults of an address' => [$one('"addresses":[{"id":"home","defaultFor":null}]'), 'customer 1 "one", addresses[0].defaultFor: a list of `billing`, `shipping` or both, each once for a customer'];
    }

    /** Only what the file says in so many words is empty: lists without an entry, or an object without the members. */
    public function testEmptyListsAndAnObjectWithoutMembersAreAnEmptySet(): void
    {
        $this->directory = sys_get_temp_dir() . '/set-customers-' . bin2hex(random_bytes(6));

        foreach (['{"customers":[],"registrations":[]}', '{}'] as $json) {
            new Filesystem()->dumpFile($this->directory . '/' . SetCustomers::FILE, $json);
            self::assertTrue(SetCustomers::read($this->directory)->isEmpty(), $json);
        }
    }

    /** @return iterable<string, array{0: array<string, mixed>, 1: string, 2?: string}> */
    public static function mistakes(): iterable
    {
        $person = static fn (array $more): array => ['persons' => [$more + ['email' => 'wrong@example.org', 'locale' => 'en']]];
        $company = ['kind' => 'company', 'companyName' => 'Example GmbH'];

        yield 'an unknown member' => [['phone' => '1'], 'customer 2 "wrong", phone is not a member of this entry'];

        yield 'an id of another form' => [['id' => 'Wrong One'], 'customer 2, id: small letters, digits and hyphens, at most 60'];

        yield 'an id twice' => [['id' => 'right'], 'customer 2 "right", id is there twice'];

        yield 'an unknown kind' => [['kind' => 'club'], 'customer 2 "wrong", kind is one of: person, company'];

        yield 'a private customer without a person' => [['persons' => []], 'customer 2 "wrong", persons: a private customer has exactly one person'];

        yield 'a private customer with a company name' => [['companyName' => 'Example GmbH'], 'customer 2 "wrong", companyName (invalid)', 'Example GmbH'];

        yield 'a company without a name' => [['kind' => 'company'], 'customer 2 "wrong", companyName (required)'];

        yield 'a VAT id of another form' => [$company + ['vatId' => 'DE12'], 'customer 2 "wrong", vatId (vat_format)', 'DE12'];

        yield 'an address that could reach somebody' => [$person(['email' => 'somebody@gmail.com']), 'customer 2 "wrong", persons[0].email: an address in small letters under example.org, example.com, example.net, example.invalid or a name that ends in .example', 'gmail'];

        yield 'an address in capitals' => [$person(['email' => 'Wrong@example.org']), 'customer 2 "wrong", persons[0].email: an address in small letters under example.org, example.com, example.net, example.invalid or a name that ends in .example'];

        yield 'the address of another person' => [$person(['email' => 'right@example.org']), 'customer 2 "wrong", persons[0].email is the address of another person of the set', 'right@'];

        yield 'an unknown language' => [$person(['locale' => 'xx']), 'customer 2 "wrong", persons[0].locale is one of: en, de, pl, fr, es, nl, it'];

        yield 'a name with a space at its end' => [$person(['lastName' => 'Late ']), 'customer 2 "wrong", persons[0].lastName: text without a space at its ends, at most 100 characters', 'Late'];

        yield 'a leading nonbreaking space' => [$person(['firstName' => "\u{00A0}Ada"]), 'customer 2 "wrong", persons[0].firstName: text without a space at its ends, at most 100 characters', 'Ada'];

        yield 'a trailing nonbreaking space' => [['registrations' => [['id' => 'late', 'email' => 'late@example.org', 'lastName' => "Late\u{00A0}", 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1]]], 'registration 1 "late", lastName: text without a space at its ends, at most 100 characters', 'Late'];

        yield 'days that are no number' => [['daysAgo' => '10'], 'customer 2 "wrong", daysAgo: whole days from 0 to 3650'];

        yield 'the trash before the creation' => [['trashedDaysAgo' => 11], 'customer 2 "wrong", trashedDaysAgo is before daysAgo'];

        yield 'an account older than its customer' => [$person(['account' => ['state' => 'active', 'daysAgo' => 11]]), 'customer 2 "wrong", persons[0].account.daysAgo is before daysAgo of the customer'];

        yield 'an invitation in the trash' => [['trashedDaysAgo' => 1] + $person(['account' => ['state' => 'invited', 'daysAgo' => 5]]), 'customer 2 "wrong", persons[0].account.state: a customer in the trash has no open invitation'];

        yield 'a sign-in of an invitation nobody accepted' => [$person(['account' => ['state' => 'invited', 'daysAgo' => 5, 'lastLoginDaysAgo' => 1]]), 'customer 2 "wrong", persons[0].account.lastLoginDaysAgo belongs to an account that was active'];

        yield 'a sign-in before the acceptance' => [$person(['account' => ['state' => 'active', 'daysAgo' => 5, 'acceptedDaysAgo' => 3, 'lastLoginDaysAgo' => 4]]), 'customer 2 "wrong", persons[0].account.lastLoginDaysAgo is before acceptedDaysAgo'];

        yield 'an acceptance before the invitation' => [$person(['account' => ['state' => 'active', 'daysAgo' => 5, 'acceptedDaysAgo' => 6]]), 'customer 2 "wrong", persons[0].account.acceptedDaysAgo is before daysAgo'];

        yield 'a sign-in before the invitation' => [$person(['account' => ['state' => 'active', 'daysAgo' => 5, 'lastLoginDaysAgo' => 6]]), 'customer 2 "wrong", persons[0].account.lastLoginDaysAgo is before daysAgo'];

        yield 'an acceptance of an invitation nobody accepted' => [$person(['account' => ['state' => 'invited', 'daysAgo' => 5, 'acceptedDaysAgo' => 4]]), 'customer 2 "wrong", persons[0].account.acceptedDaysAgo belongs to an account that was active'];

        yield 'an earlier state of an account that is active' => [$person(['account' => ['state' => 'active', 'from' => 'invited', 'daysAgo' => 5]]), 'customer 2 "wrong", persons[0].account.from belongs to a deactivated account'];

        yield 'a mail of an invitation somebody accepted' => [$person(['account' => ['state' => 'active', 'mail' => 'failed', 'daysAgo' => 5]]), 'customer 2 "wrong", persons[0].account.mail belongs to an invitation nobody accepted'];

        yield 'a private customer with the word of a company on who entered it' => [['entered' => 'staff'], 'customer 2 "wrong", entered speaks of a company; a private customer takes it from its person'];

        yield 'a private customer that is shared' => [['shared' => true], 'customer 2 "wrong", shared speaks of a company; a private customer takes it from its person'];

        yield 'a company the customer entered and staff shared' => [$company + ['entered' => 'customer', 'shared' => true], 'customer 2 "wrong", shared: what the customer entered needs no sharing'];

        yield 'a contact detail of an unknown kind' => [['contacts' => [['kind' => 'pager', 'value' => '1']]], 'customer 2 "wrong", contacts[0].kind is one of: email, phone, mobile, fax'];

        yield 'a number with letters' => [['contacts' => [['kind' => 'phone', 'value' => 'call me']]], 'customer 2 "wrong", contacts[0].value (invalid)', 'call me'];

        yield 'a number without a digit' => [['contacts' => [['kind' => 'fax', 'value' => '+ ( ) -']]], 'customer 2 "wrong", contacts[0].value (digits)'];

        yield 'a contact detail the customer entered and staff shared' => [['contacts' => [['kind' => 'phone', 'value' => '+49 221 4710 100', 'entered' => 'customer', 'shared' => true]]], 'customer 2 "wrong", contacts[0].shared: what the customer entered needs no sharing'];

        yield 'a private customer without a surname or address' => [['persons' => [['firstName' => 'Late', 'locale' => 'en']]], 'customer 2 "wrong", persons[0].email (required)'];

        yield 'too many employees' => [$company + ['persons' => array_fill(0, 51, ['lastName' => 'Test', 'locale' => 'en'])], 'customer 2 "wrong", persons: a list of at most 50 objects'];

        yield 'long function' => [$person(['function' => str_repeat('x', 101)]), 'customer 2 "wrong", persons[0].function: text without a space at its ends, at most 100 characters'];

        yield 'invitation with colleagues' => [$company + ['persons' => [['email' => 'first@example.org', 'locale' => 'en', 'account' => ['state' => 'invited', 'daysAgo' => 1]], ['lastName' => 'Other', 'locale' => 'en']]], 'customer 2 "wrong", persons[0].account: a company with several persons cannot open an account'];

        yield 'a contact person without an address and without a family name' => [$company + ['persons' => [['firstName' => 'Only', 'locale' => 'en']]], 'customer 2 "wrong", persons[0].lastName (required)'];

        yield 'an account of a contact person without an address' => [$company + ['persons' => [['lastName' => 'Late', 'locale' => 'en', 'account' => ['state' => 'active', 'daysAgo' => 5]]]], 'customer 2 "wrong", persons[0].account: a person without an address has no account'];

        yield 'a contact address that could reach somebody' => [$person(['contacts' => [['kind' => 'email', 'value' => 'info@example.de']]]), 'customer 2 "wrong", persons[0].contacts[0].value: an address in small letters under example.org, example.com, example.net, example.invalid or a name that ends in .example', 'example.de'];

        yield 'more contact details than a customer has' => [['contacts' => array_fill(0, 101, ['kind' => 'phone', 'value' => '+49 221 4710 100'])], 'customer 2 "wrong", contacts: a list of at most 100 objects'];

        yield 'shared what the customer entered' => [['addresses' => [['id' => 'home', 'entered' => 'customer', 'shared' => true]]], 'customer 2 "wrong", addresses[0].shared: what the customer entered needs no sharing'];

        yield 'an address twice' => [['addresses' => [['id' => 'home'], ['id' => 'home']]], 'customer 2 "wrong", addresses[1].id is there twice'];

        yield 'a role that is none' => [['addresses' => [['id' => 'home', 'defaultFor' => ['delivery']]]], 'customer 2 "wrong", addresses[0].defaultFor: a list of `billing`, `shipping` or both, each once for a customer'];

        yield 'two defaults for one role' => [['addresses' => [['id' => 'a', 'defaultFor' => ['billing']], ['id' => 'b', 'defaultFor' => ['billing']]]], 'customer 2 "wrong", addresses[1].defaultFor: a list of `billing`, `shipping` or both, each once for a customer'];

        yield 'a registration with the address of a person' => [['registrations' => [['id' => 'late', 'email' => 'right@example.org', 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1]]], 'registration 1 "late", email is the address of a person or of another registration of the set', 'right@'];

        yield 'a registration in an unknown state' => [['registrations' => [['id' => 'late', 'email' => 'late@example.org', 'locale' => 'en', 'state' => 'confirmed', 'daysAgo' => 1]]], 'registration 1 "late", state is one of: pending, expired, trash'];
    }

    public function testTheCustomersOfTheAgencyAreInventedAndInEveryState(): void
    {
        $set = SetCustomers::read(self::AGENCY);
        $kinds = array_count_values(array_column($set->customers, 'kind'));
        self::assertSame(64, \count($set->customers));
        self::assertEqualsWithDelta(0.5, $kinds['company'] / 64, 0.1);
        $states = [];
        $countries = [];
        $numbers = [];
        $contacts = ['none' => 0, 'most' => 0];
        $books = [0, 0, 0];
        $languages = [];
        // Every kind of contact detail, with and without a label, of the company and of its contact person.
        $levels = ['company' => [], 'contact person' => []];

        foreach ($set->customers as $customer) {
            $details = [...$customer['contacts'], ...array_merge(...array_column($customer['persons'], 'contacts'))];
            $languages = [...$languages, ...array_column($customer['persons'], 'locale')];

            foreach ('company' === $customer['kind'] ? ['company' => $customer['contacts'], 'contact person' => array_merge(...array_column($customer['persons'], 'contacts'))] : [] as $level => $ofLevel) {
                foreach ($ofLevel as $detail) {
                    $levels[$level][$detail['kind'] . (null === $detail['label'] ? '' : ' with a label')] = true;
                }
            }
            $contacts['none'] += [] === $details ? 1 : 0;
            $contacts['most'] = max($contacts['most'], \count($details));
            ++$books[min(2, \count($customer['addresses']))];

            foreach ($details as $detail) {
                $contacts[$detail['kind']] = ($contacts[$detail['kind']] ?? 0) + 1;
                $contacts[null === $detail['label'] ? 'plain' : 'labelled'] = ($contacts[null === $detail['label'] ? 'plain' : 'labelled'] ?? 0) + 1;

                if ('email' !== $detail['kind']) {
                    $numbers[] = $detail['value'];
                }
            }

            foreach ($customer['addresses'] as $address) {
                $countries[$address['postal']['country']] = true;
                $numbers[] = $address['postal']['phone'] ?? null;
            }
            $account = $customer['persons'][0]['account'] ?? null;
            $state = match (true) {
                null === $account                   => 'none',
                'deactivated' === $account['state'] => 'deactivated',
                'active' === $account['state']      => 'active',
                'failed' === $account['mail']       => 'invited, mail failed',
                $account['daysAgo'] > 2             => 'invited, link expired',
                default                             => 'invited, mail sent',
            };
            $states[$state] = ($states[$state] ?? 0) + 1;
            $states['trash'] = ($states['trash'] ?? 0) + (null === $customer['trashedDaysAgo'] ? 0 : 1);
            $states['no person'] = ($states['no person'] ?? 0) + ([] === $customer['persons'] ? 1 : 0);
            $states['person without an address'] = ($states['person without an address'] ?? 0) + ([] !== $customer['persons'] && null === $customer['persons'][0]['email'] ? 1 : 0);

            if (null !== $customer['vatId']) {
                self::assertFalse($this->hasRightCheckDigit($customer['vatId']), $customer['id']);
            }
        }
        ksort($states);
        self::assertSame(['active' => 33, 'deactivated' => 4, 'invited, link expired' => 3, 'invited, mail failed' => 2, 'invited, mail sent' => 4, 'no person' => 2, 'none' => 18, 'person without an address' => 1, 'trash' => 3], $states);
        self::assertSame(['pending' => 3, 'expired' => 2, 'trash' => 1], array_count_values(array_column($set->registrations, 'state')));
        self::assertEqualsCanonicalizing(['DE', 'AT', 'CH', 'PL', 'FR', 'NL', 'IT', 'ES'], array_keys($countries));
        self::assertEqualsCanonicalizing(['de', 'en', 'fr', 'es', 'it', 'nl', 'pl'], array_keys(array_count_values($languages)));
        $every = ['email', 'email with a label', 'fax', 'fax with a label', 'mobile', 'mobile with a label', 'phone', 'phone with a label'];

        foreach ($levels as $level => $kinds) {
            ksort($kinds);
            self::assertSame($every, array_keys($kinds), $level);
        }
        self::assertGreaterThan(0, min($contacts['none'], $contacts['email'], $contacts['phone'], $contacts['mobile'], $contacts['fax'], $contacts['plain'], $contacts['labelled']));
        // One customer stands just below the limit of R-31-119, where the list of its contact details is longest.
        self::assertSame(ContactDetail::LIMIT - 1, $contacts['most']);
        self::assertGreaterThan(0, min($books[0] ?? 0, $books[1] ?? 0, $books[2] ?? 0));
        self::assertGreaterThan(700, max([0, ...array_column($set->customers, 'daysAgo')]));

        $numbers = array_values(array_filter($numbers, is_string(...)));
        $byCountry = array_count_values(array_map(static fn (string $number): string => substr($number, 0, 3), $numbers));
        self::assertEqualsCanonicalizing([...array_keys(self::RESERVED), ...self::NO_RANGE], array_keys($byCountry), 'A number of a country nobody decided about.');
        self::assertGreaterThan(50, $byCountry['+49']);

        foreach ($numbers as $number) {
            self::assertMatchesRegularExpression(self::RESERVED[substr($number, 0, 3)] ?? self::IMPOSSIBLE, $number);
        }
    }

    /** The check digit of a VAT id of the eight countries of the set, by the rule of each. */
    private function hasRightCheckDigit(string $vatId): bool
    {
        $digits = array_map(intval(...), str_split((string) preg_replace('/\D/', '', $vatId)));
        $weighted = static fn (array $weights): int => array_sum(array_map(static fn (int $digit, int $weight): int => $digit * $weight, \array_slice($digits, 0, \count($weights)), $weights));
        $doubled = static fn (int $digit): int => intdiv(2 * $digit, 10) + 2 * $digit % 10;

        switch (substr($vatId, 0, 2)) {
            case 'DE':
                $product = 10;

                foreach (\array_slice($digits, 0, 8) as $digit) {
                    $sum = 0 === ($digit + $product) % 10 ? 10 : ($digit + $product) % 10;
                    $product = 2 * $sum % 11;
                }

                return (11 - $product) % 10 === $digits[8];

            case 'AT':
                return (10 - ($digits[0] + $doubled($digits[1]) + $digits[2] + $doubled($digits[3]) + $digits[4] + $doubled($digits[5]) + $digits[6] + 4) % 10) % 10 === $digits[7];

            case 'CH':
                return (11 - $weighted([5, 4, 3, 2, 7, 6, 5, 4]) % 11) % 11 === $digits[8];

            case 'PL':
                return $weighted([6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11 === $digits[9];

            case 'NL':
                return $weighted([9, 8, 7, 6, 5, 4, 3, 2]) % 11 === $digits[8];

            case 'IT':
                return (10 - ($digits[0] + $doubled($digits[1]) + $digits[2] + $doubled($digits[3]) + $digits[4] + $doubled($digits[5]) + $digits[6] + $doubled($digits[7]) + $digits[8] + $doubled($digits[9])) % 10) % 10 === $digits[10];

            case 'ES':
                return (10 - ($doubled($digits[0]) + $digits[1] + $doubled($digits[2]) + $digits[3] + $doubled($digits[4]) + $digits[5] + $doubled($digits[6])) % 10) % 10 === $digits[7];

            case 'FR':
                return (12 + 3 * ((int) substr($vatId, 4) % 97)) % 97 === (int) substr($vatId, 2, 2);

            default:
                self::fail('A VAT id of a country without a rule here.');
        }
    }

    /** @param array<string, mixed> $data */
    private function read(array $data): SetCustomers
    {
        $this->directory = sys_get_temp_dir() . '/set-customers-' . bin2hex(random_bytes(6));
        new Filesystem()->dumpFile($this->directory . '/' . SetCustomers::FILE, json_encode($data, \JSON_THROW_ON_ERROR));

        return SetCustomers::read($this->directory);
    }
}
