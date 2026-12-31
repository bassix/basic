<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Domain\Person\ContactDetail;
use App\Core\Customers\Domain\Person\ContactKind;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\Connection;
use Symfony\Component\Uid\Uuid;

/**
 * What the loader of a set does with its customers after staff changed them, through the entry of the command, for both
 * content models (issue 2868, review round 2 and the look before round 3). A second run changes nothing and refuses
 * nothing. `--overwrite` restores every customer of the file, also one whose address staff gave to another customer of the
 * set, and keeps the customer made by hand. An address that somebody outside the set holds stops the overwrite before it
 * writes. Pruning takes the customer that left the file, in whatever state staff left it, and a customer that got another
 * key in the file keeps its address. A mistake in the file stops the command with the entry and the field.
 */
trait SetCustomersContract
{
    /**
     * @param string                           $file where `customers.json` of the set goes
     * @param \Closure(bool): string           $load reads the set again and loads it, with or without overwrite
     * @param \Closure(string, string): string $uuid the id of a record of the set by kind and key
     */
    private function assertTheCustomersOfASetSurviveStaffOverwriteAndPruning(string $file, \Closure $load, \Closure $uuid): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $staff = $c->get(ManagePeople::class);
        $private = static fn (string $id): array => ['id' => $id, 'kind' => 'person', 'daysAgo' => 3, 'persons' => [['email' => $id . '@example.org', 'firstName' => ucfirst($id), 'locale' => 'en']]];
        $firm = [
            'id'        => 'firm', 'kind' => 'company', 'companyName' => 'Example GmbH', 'daysAgo' => 5,
            'persons'   => [['email' => 'firm@example.org', 'lastName' => 'Contact', 'locale' => 'en', 'contacts' => [['kind' => 'mobile', 'value' => '+49 171 39200 90']]]],
            'contacts'  => [['kind' => 'phone', 'value' => '+49 221 4710 190']],
            'addresses' => [['id' => 'office', 'company' => 'Example GmbH', 'street' => 'Example Street 1', 'postalCode' => '50667', 'city' => 'Köln', 'country' => 'DE', 'defaultFor' => ['billing', 'shipping']]],
        ];
        $write = static function (array $customers, string $registration = 'waits') use ($file): void {
            $waits = ['id' => $registration, 'email' => 'waits@example.org', 'locale' => 'en', 'state' => 'pending', 'daysAgo' => 1];
            file_put_contents($file, json_encode(['customers' => $customers, 'registrations' => [$waits]], \JSON_THROW_ON_ERROR));
        };
        $all = [$private('one'), $private('two'), $firm, $private('binned'), $private('gone'), $private('kind')];
        $id = static fn (string $key): string => $uuid('customer', $key);
        $revision = static fn (string $key): int => (int) $db->fetchOne('SELECT revision FROM customer WHERE id = ?', [$id($key)]);
        $state = fn (): array => $this->customersOfTheDatabase($db);

        $write($all);
        self::assertSame('loaded', $load(false));
        $loaded = $state();
        self::assertSame($this->sorted(array_map($id, ['one', 'two', 'firm', 'binned', 'gone', 'kind'])), array_keys($loaded['customers']));
        self::assertSame(['active'], array_values(array_unique(array_column($loaded['customers'], 'status'))));
        self::assertSame('unchanged', $load(false));
        self::assertSame($loaded, $state(), 'A second run changes nothing.');

        // Staff at work. The address of `one` goes to `two`. The contact person of the company is erased for good, and the
        // company gets another person and one more telephone number. A private customer becomes a company and takes the
        // address of the registration of the set, which staff deleted. One customer is invited and then in the trash, one is
        // deleted for good, and one customer is made by hand.
        $now = $c->get(Clock::class)->now();
        $person = static fn (string $key): string => (string) $db->fetchOne('SELECT id FROM customer_person WHERE customer_id = ?', [$id($key)]);
        $db->update('customer_person', ['email' => 'moved@example.org'], ['customer_id' => $id('one')]);
        $db->update('customer_person', ['email' => 'one@example.org'], ['customer_id' => $id('two')]);
        $staff->erasePerson('staff-of-the-test', $id('firm'), $person('firm'), $revision('firm'));
        $c->get(People::class)->addPerson(Person::enteredByStaff(Uuid::v7()->toRfc4122(), $id('firm'), 'second@example.org', 'Second', 'Person', 'en', $now));
        $c->get(CustomerContacts::class)->add(new ContactDetail(Uuid::v7()->toRfc4122(), $id('firm'), null, ContactKind::Fax, '+49 221 4710 191', null, Source::Staff, null, $now, $now));
        $db->delete('customer_registration', ['id' => $uuid('customer-registration', 'waits')]);
        $db->update('customer', ['kind' => 'company', 'company_name' => 'Changed GmbH'], ['id' => $id('kind')]);
        $db->update('customer_person', ['email' => 'waits@example.org'], ['customer_id' => $id('kind')]);
        self::assertNotNull($c->get(CustomerAccounts::class)->invite(new PersonId($person('binned')), $now));
        $staff->trash('staff-of-the-test', $id('binned'), $revision('binned'));
        $staff->trash('staff-of-the-test', $id('gone'), $revision('gone'));
        $staff->delete('staff-of-the-test', $id('gone'), $revision('gone'));
        $hand = Uuid::v7()->toRfc4122();
        $handPerson = Uuid::v7()->toRfc4122();
        $c->get(People::class)->add(
            Customer::created($hand, ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null], Source::Staff, $handPerson, $now),
            Person::enteredByStaff($handPerson, $hand, 'hand@example.org', 'Made', 'By hand', 'en', $now),
        );
        $changed = $state();
        self::assertNotSame($loaded, $changed);
        self::assertArrayNotHasKey($id('gone'), $changed['customers']);

        // Without overwrite the set is loaded already: nothing is written, so nothing is refused either.
        self::assertSame('unchanged', $load(false));
        self::assertSame($changed, $state(), 'A run without overwrite leaves what staff did.');

        // `--overwrite` restores all six as the file has them, also the two that exchanged an address, and keeps the one made by hand.
        self::assertSame('replaced', $load(true));
        $restored = $state();
        self::assertSame($changed['customers'][$hand], $restored['customers'][$hand], 'The customer made by hand is as it was.');
        unset($restored['customers'][$hand]);
        self::assertSame($loaded, $restored, '`--overwrite` restores what the file says.');

        // An address that a customer outside the set holds stops the overwrite before it writes; a plain run still changes nothing.
        $db->update('customer_person', ['email' => 'elsewhere@example.org'], ['customer_id' => $id('one')]);
        $db->update('customer_person', ['email' => 'one@example.org'], ['customer_id' => $hand]);
        $taken = $state();
        self::assertSame('unchanged', $load(false));

        try {
            $load(true);
            self::fail('The set took the address of a customer made by hand.');
        } catch (\Throwable $refused) {
            self::assertStringContainsString('customer "one", persons[0].email is the address of a customer that is not of this set.', $refused->getMessage());
        }
        self::assertSame($taken, $state(), 'The refused overwrite wrote nothing.');
        $db->update('customer_person', ['email' => 'hand@example.org'], ['customer_id' => $hand]);

        // Three customers leave the file. Staff changed each before: one is in the trash, one deleted for good, one has another
        // address. Pruning takes what is left of them, restores the others and keeps the one made by hand.
        $staff->trash('staff-of-the-test', $id('two'), $revision('two'));
        $staff->trash('staff-of-the-test', $id('gone'), $revision('gone'));
        $staff->delete('staff-of-the-test', $id('gone'), $revision('gone'));
        $db->update('customer_person', ['email' => 'renamed@example.org'], ['customer_id' => $id('kind')]);
        $write([$private('one'), $firm, $private('binned')]);
        self::assertSame('replaced', $load(true));
        $pruned = $state();
        self::assertSame($this->sorted([$hand, $id('binned'), $id('firm'), $id('one')]), array_keys($pruned['customers']));
        self::assertSame('hand@example.org', $pruned['customers'][$hand]['persons'][0]['email']);
        unset($pruned['customers'][$hand]);
        self::assertSame(array_intersect_key($loaded['customers'], $pruned['customers']), $pruned['customers']);
        self::assertSame($loaded['registrations'], $pruned['registrations']);

        // The file gives a customer and the registration another key and leaves their addresses. Both loaders prune after the
        // load, so the old rows are still there when the new ones are written: they are the set's, and they go first.
        $write([['id' => 'first'] + $private('one'), $firm, $private('binned')], 'waits-again');
        self::assertSame('replaced', $load(true));
        $renamed = $state();
        self::assertSame($this->sorted([$hand, $id('binned'), $id('firm'), $id('first')]), array_keys($renamed['customers']));
        self::assertSame($loaded['customers'][$id('one')], $renamed['customers'][$id('first')]);
        self::assertSame([['id' => $uuid('customer-registration', 'waits-again'), 'email' => 'waits@example.org', 'status' => 'pending']], $renamed['registrations']);
        self::assertSame('unchanged', $load(false));
        self::assertSame($renamed, $state());

        // A mistake in the file stops every run of the command with the entry and the field, and nothing is changed.
        $wrong = $private('binned');
        $wrong['persons'][0]['locale'] = 'xx';
        $write([['id' => 'first'] + $private('one'), $firm, $wrong], 'waits-again');

        foreach ([false, true] as $overwrite) {
            try {
                $load($overwrite);
                self::fail('The mistake was loaded.');
            } catch (\Throwable $refused) {
                self::assertStringContainsString('Invalid customers.json: customer 3 "binned", persons[0].locale is one of: ', $refused->getMessage());
            }
            self::assertSame($renamed, $state());
        }
    }

    /**
     * @param list<string> $ids
     *
     * @return list<string>
     */
    private function sorted(array $ids): array
    {
        sort($ids);

        return $ids;
    }

    /**
     * Everything of the customers that a file decides: no time and no generated id of a row below the customer.
     *
     * @return array{customers: array<string, array<string, mixed>>, registrations: list<array<string, mixed>>}
     */
    private function customersOfTheDatabase(Connection $db): array
    {
        $customers = [];

        foreach ($db->fetchAllAssociative('SELECT id, kind, company_name, vat_id, status, main_person_id FROM customer ORDER BY id') as $row) {
            $key = (string) $row['id'];
            $customers[$key] = [
                'kind'      => $row['kind'], 'companyName' => $row['company_name'], 'vatId' => $row['vat_id'], 'status' => $row['status'], 'mainPerson' => null !== $row['main_person_id'],
                'persons'   => $db->fetchAllAssociative('SELECT email, first_name, last_name, locale FROM customer_person WHERE customer_id = ? ORDER BY id', [$key]),
                'contacts'  => $db->fetchAllAssociative('SELECT kind, value, label, person_id IS NOT NULL AS of_person FROM customer_contact WHERE customer_id = ? ORDER BY kind, value', [$key]),
                'addresses' => (int) $db->fetchOne('SELECT COUNT(*) FROM customer_address WHERE customer_id = ?', [$key]),
                'accounts'  => (int) $db->fetchOne('SELECT COUNT(*) FROM customer_account a JOIN customer_person p ON p.id = a.person_id WHERE p.customer_id = ?', [$key]),
            ];
        }

        return ['customers' => $customers, 'registrations' => $db->fetchAllAssociative('SELECT id, email, status FROM customer_registration ORDER BY email')];
    }
}
