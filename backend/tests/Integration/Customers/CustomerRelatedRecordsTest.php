<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\Person\RelatedRecords;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Persistence\AddressMatch;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonV4Kernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Customers and the records with the same e-mail address (#2517; plan 31, section 12): matched by the normalized
 * address when read, and left out without id, count or sign for a viewer without the right or with the module off.
 */
#[Group('critical')]
final class CustomerRelatedRecordsTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string CUSTOMER_ADDRESS = 'jose@example.org';

    /** kind => [module, the right to read it] */
    private const array AREAS = [
        'subscriber' => ['newsletter', 'newsletter.subscribers.read'],
        'enquiry'    => ['contact', 'contact.read'],
        'comment'    => ['comments', 'comments.read'],
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEveryCombinationOfRightsAndModulesShowsExactlyTheOpenAreas(): void
    {
        $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        $records = ['subscriber' => $this->subscriber(self::CUSTOMER_ADDRESS), 'enquiry' => $this->enquiry(self::CUSTOMER_ADDRESS), 'comment' => $this->comment(self::CUSTOMER_ADDRESS)];
        $states = self::getContainer()->get(ModuleStates::class);
        $service = self::getContainer()->get(RelatedRecords::class);
        $kinds = array_keys(self::AREAS);

        for ($modules = 0; $modules < 8; ++$modules) {
            foreach ($kinds as $bit => $kind) {
                $states->save(self::AREAS[$kind][0], 0 !== ($modules & (1 << $bit)));
            }

            for ($rights = 0; $rights < 8; ++$rights) {
                $held = [];
                $open = [];

                foreach ($kinds as $bit => $kind) {
                    if (0 !== ($rights & (1 << $bit))) {
                        $held[] = self::AREAS[$kind][1];
                    }

                    if (0 !== ($rights & $modules & (1 << $bit))) {
                        $open[] = $kind;
                    }
                }
                $may = static fn (string $permission): bool => \in_array($permission, $held, true);
                $case = 'modules ' . $modules . ', rights ' . $rights;
                self::assertSame($open, array_column(array_merge(...array_column($service->of($customer, $may), 'items')), 'kind'), $case);

                foreach ($records as $kind => $record) {
                    $expected = \in_array($kind, $open, true) ? ['id' => $customer, 'label' => self::CUSTOMER_ADDRESS] : null;
                    self::assertSame($expected, $service->customerFor($kind, $record, $may), $case . ', ' . $kind);
                }
            }
        }
    }

    public function testAddressesMatchNormalizedAndOnlyWhatIsNotInTheTrashAndNotOfAnAccount(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS, 'Jose', 'Example');
        $related = '/api/admin/customers/' . $customer . '/related';
        self::assertSame([], $client->request('GET', $related)->toArray()['items']);

        $subscriber = $this->subscriber('jose@example.org', 'pending');
        // Typed with capitals; another person with an accent, a longer address, the trash and an account are no match.
        $enquiry = $this->enquiry('JOSE@Example.ORG', 'done');
        $this->enquiry('josé@example.org');
        $this->enquiry('ajose@example.org');
        $this->enquiry('jose@example.org', 'trash');
        $comment = $this->comment('Jose@example.org', 'approved');
        $this->comment('josé@example.org');
        $this->comment('jose@example.org', 'trash');
        // The line opens "All" of the comments, which shows no spam, so spam is not counted.
        $this->comment('jose@example.org', 'spam');
        $own = $this->comment(null, 'approved', 'customer');

        self::assertSame([['address' => self::CUSTOMER_ADDRESS, 'member' => self::db()->fetchOne('SELECT main_person_id FROM customer WHERE id = ?', [$customer]), 'items' => [
            ['kind' => 'subscriber', 'count' => 1, 'view' => 'pending'],
            ['kind' => 'enquiry', 'count' => 1, 'view' => 'done'],
            ['kind' => 'comment', 'count' => 1, 'view' => 'all'],
        ]]], $client->request('GET', $related)->toArray()['items']);

        foreach (['subscriber' => $subscriber, 'enquiry' => $enquiry, 'comment' => $comment] as $kind => $id) {
            self::assertSame(['id' => $customer, 'label' => 'Jose Example'], $client->request('GET', $this->forRecord($kind, $id))->toArray()['customer'] ?? null, $kind);
        }
        self::assertArrayNotHasKey('customer', $client->request('GET', $this->forRecord('comment', $own))->toArray());
        self::assertArrayNotHasKey('customer', $client->request('GET', $this->forRecord('enquiry', $this->enquiry('nobody@example.org')))->toArray());
        self::assertArrayNotHasKey('customer', $client->request('GET', $this->forRecord('unknown', $enquiry))->toArray());
    }

    public function testTheOwnerAndItsNameComeFromOneStatement(): void
    {
        $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        $service = self::getContainer()->get(RelatedRecords::class);
        self::assertInstanceOf(PersonV4Kernel::class, self::$kernel);
        $counter = self::$kernel->queryCounter();

        foreach (['subscriber' => $this->subscriber(self::CUSTOMER_ADDRESS), 'enquiry' => $this->enquiry(self::CUSTOMER_ADDRESS), 'comment' => $this->comment(self::CUSTOMER_ADDRESS)] as $kind => $id) {
            $before = $counter->queries;
            self::assertSame(['id' => $customer, 'label' => self::CUSTOMER_ADDRESS], $service->customerFor($kind, $id, static fn (string $permission): bool => true));
            self::assertSame(1, $counter->queries - $before, $kind);
        }
    }

    public function testRelatedLinksOpenTheCountedRecordsOnTheStarter(): void
    {
        $client = $this->signedInClient(starter: true);

        foreach (['customers', 'newsletter', 'contact'] as $module) {
            self::getContainer()->get(ModuleStates::class)->save($module, true);
        }
        self::assertFalse(self::getContainer()->get(ModuleGate::class)->isAvailable('customer_account'));
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        $expected = [
            'newsletter/subscribers' => $this->subscriber(self::CUSTOMER_ADDRESS),
            'contact-requests'       => $this->enquiry(self::CUSTOMER_ADDRESS),
        ];
        $this->subscriber('other@example.org');
        $this->enquiry('other@example.org');
        $group = $client->request('GET', '/api/admin/customer-records/' . $customer . '/related')->toArray()['items'][0];
        self::assertSame(['subscriber', 'enquiry'], array_column($group['items'], 'kind'));
        self::assertSame([1, 1], array_column($group['items'], 'count'));

        foreach ($expected as $path => $id) {
            $response = $client->request('GET', '/api/admin/' . $path . '?customer=' . $customer . '&member=' . $group['member']);
            self::assertSame(200, $response->getStatusCode(), $path);
            self::assertSame([$id], array_column($response->toArray()['items'], 'id'), $path);
        }
    }

    public function testTheThreeListsMatchExactlyEvenBeyondTheSearchLimit(): void
    {
        $client = $this->client();
        $email = 'a@' . str_repeat(str_repeat('b', 63) . '.', 3) . 'abc.org';
        self::assertSame(201, \strlen($email));
        $customer = $this->customer($email);
        $expected = [
            'contact-requests'       => [$this->enquiry(strtoupper($email)), $this->enquiry($email, 'done'), $this->enquiry($email, 'spam')],
            'comments'               => [$this->comment(strtoupper($email)), $this->comment($email, 'approved')],
            'newsletter/subscribers' => [$this->subscriber($email)],
        ];
        $this->enquiry($email, 'trash');
        $this->comment($email, 'spam');
        $this->comment($email, 'trash');
        $this->comment($email, 'approved', 'customer');
        $this->subscriber('x' . $email);
        $this->comment('x' . $email);
        $other = $this->enquiry('x' . $email);
        self::db()->update('contact_request', ['message' => $email], ['id' => $other]);
        $related = $client->request('GET', '/api/admin/customers/' . $customer . '/related')->toArray()['items'];
        self::assertSame('all', $related[0]['items'][1]['view']);
        self::assertSame([1, 3, 2], array_column($related[0]['items'], 'count'));

        foreach ($expected as $path => $ids) {
            $url = '/api/admin/' . $path . '?customer=' . $customer;
            $page = $client->request('GET', $url)->toArray();
            self::assertEqualsCanonicalizing($ids, array_column($client->request('GET', $url . '&member=' . $related[0]['member'])->toArray()['items'], 'id'), $path);
            self::assertSame(\count($ids), $page['total'], $path);
            self::assertEqualsCanonicalizing($ids, array_column($page['items'], 'id'), $path);
            self::assertSame(0, $client->request('GET', $url . '&member=' . Uuid::v7())->toArray()['total']);
            self::assertSame(422, $client->request('GET', '/api/admin/' . $path . '?customer[]=bad')->getStatusCode());
        }

        $member = self::personBeside($customer, 'someone@example.org')['person'];
        $id = $this->enquiry('someone@example.org');
        $url = '/api/admin/contact-requests?customer=' . $customer;
        self::assertSame(4, $client->request('GET', $url)->toArray()['total']);
        self::assertSame(4, $client->request('GET', $url . '&status=all')->toArray()['total']);
        self::assertSame(2, $client->request('GET', $url . '&status=open')->toArray()['total']);
        self::assertSame([$id], array_column($client->request('GET', $url . '&member=' . $member)->toArray()['items'], 'id'));
        self::db()->update('customer', ['status' => 'trash', 'trashed_at' => '2031-03-02 10:00:00'], ['id' => $customer]);
        self::assertSame(0, $client->request('GET', $url)->toArray()['total']);
    }

    public function testTheFilterRefusesWithoutIdentifyingTheCustomer(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        self::signInAs($client, self::staff('inbox@example.org', profiles: [Profile::Contact]));
        self::assertSame(200, $client->request('GET', '/api/admin/contact-requests')->getStatusCode());

        foreach ([$customer, Uuid::v7()->toRfc4122(), 'bad'] as $value) {
            $response = $client->request('GET', '/api/admin/contact-requests?customer=' . $value);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString($value, $response->getContent(false));
            self::assertStringNotContainsString(self::CUSTOMER_ADDRESS, $response->getContent(false));
        }
        self::signInAs($client, self::staff('other@example.org'));
        self::getContainer()->get(ModuleStates::class)->save('comments', false);
        self::assertSame(403, $client->request('GET', '/api/admin/comments?customer=' . $customer)->getStatusCode());
        self::getContainer()->get(ModuleStates::class)->save('comments', true);
        self::getContainer()->get(ModuleStates::class)->save('customers', false);

        foreach (['contact-requests', 'comments', 'newsletter/subscribers'] as $path) {
            self::assertSame(403, $client->request('GET', '/api/admin/' . $path . '?customer=' . $customer)->getStatusCode());
        }
    }

    public function testMoreThanNinetyNineAreCountedAsOneHundred(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);

        $related = '/api/admin/customers/' . $customer . '/related';
        $spam = $this->comment(self::CUSTOMER_ADDRESS, 'spam');
        self::assertSame([], $client->request('GET', $related)->toArray()['items'], 'Spam alone is no line.');
        // The comment itself still names the customer.
        self::assertSame($customer, $client->request('GET', self::forRecord('comment', $spam))->toArray()['customer']['id'] ?? null);

        for ($i = 0; $i < 103; ++$i) {
            $this->comment(self::CUSTOMER_ADDRESS, 'approved');
        }
        self::assertSame([['address' => self::CUSTOMER_ADDRESS, 'member' => self::db()->fetchOne('SELECT main_person_id FROM customer WHERE id = ?', [$customer]), 'items' => [['kind' => 'comment', 'count' => 100, 'view' => 'all']]]], $client->request('GET', $related)->toArray()['items']);
    }

    public function testACustomerInTheTrashIsShownInNeitherDirection(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        $enquiry = $this->enquiry(self::CUSTOMER_ADDRESS);
        self::db()->update('customer', ['status' => 'trash', 'trashed_at' => '2031-03-02 10:00:00'], ['id' => $customer]);

        self::assertSame(404, $client->request('GET', '/api/admin/customers/' . $customer . '/related')->getStatusCode());
        self::assertArrayNotHasKey('customer', $client->request('GET', $this->forRecord('enquiry', $enquiry))->toArray());
    }

    /** Company and person have one name everywhere (R-31-120), and a record of a colleague leads to the same customer. */
    public function testARecordNamesTheCompanyOfThePersonWhoWroteIt(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS, 'Jose', 'Example');
        self::personBeside($customer, 'colleague@example.org');

        foreach ([self::CUSTOMER_ADDRESS, 'colleague@example.org'] as $address) {
            self::assertSame(['id' => $customer, 'label' => 'Beside Ltd'], $client->request('GET', $this->forRecord('enquiry', $this->enquiry($address)))->toArray()['customer'] ?? null, $address);
        }
        $empty = $client->request('POST', '/api/admin/customers', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"companyName":"Nobody Ltd"}'])->toArray();
        self::assertSame([], $client->request('GET', '/api/admin/customers/' . $empty['id'] . '/related')->toArray()['items'], 'A company without a person has no address to look for.');
    }

    /** R-31-135: a group for every address, contact details of the kind e-mail with them, and the line of the other customers. */
    public function testEveryAddressHasItsGroupAndOneThatOtherCustomersHaveSaysSo(): void
    {
        $client = $this->client();
        $company = $client->request('POST', '/api/admin/customers', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"companyName":"Shared Ltd","contacts":[{"kind":"email","value":"Info@Example.org"},{"kind":"phone","value":"+49 2133 1"}]}'])->toArray();
        $other = $this->customer(self::CUSTOMER_ADDRESS);
        $enquiry = $this->enquiry('info@example.org');
        $related = '/api/admin/customers/' . $company['id'] . '/related';

        $contact = self::db()->fetchOne("SELECT id FROM customer_contact WHERE customer_id = ? AND kind = 'email'", [$company['id']]);
        self::assertSame([['address' => 'info@example.org', 'member' => $contact, 'items' => [['kind' => 'enquiry', 'count' => 1, 'view' => 'open']]]], $client->request('GET', $related)->toArray()['items']);
        $url = '/api/admin/contact-requests?customer=' . $company['id'] . '&member=' . $contact;
        self::assertSame([$enquiry], array_column($client->request('GET', $url)->toArray()['items'], 'id'));
        self::assertArrayNotHasKey('customer', $client->request('GET', $this->forRecord('enquiry', $enquiry))->toArray(), 'A contact detail never says who a customer is.');
        $client->request('POST', '/api/admin/customers/' . $other . '/contacts', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"version":1,"personId":null,"kind":"email","value":"info@example.org"}']);
        self::assertSame([['address' => 'info@example.org', 'member' => $contact, 'items' => [['kind' => 'enquiry', 'count' => 1, 'view' => 'open'], ['kind' => 'customer', 'count' => 2, 'view' => 'all']]]], $client->request('GET', $related)->toArray()['items']);
    }

    public function testWithoutCustomersReadOrWithoutCustomersNothingAnswers(): void
    {
        $client = $this->client();
        $customer = $this->customer(self::CUSTOMER_ADDRESS);
        $enquiry = $this->enquiry(self::CUSTOMER_ADDRESS);
        $paths = ['/api/admin/customers/' . $customer . '/related', $this->forRecord('enquiry', $enquiry)];

        // These profiles read contact requests or comments, not customers.
        foreach ([Profile::Contact, Profile::Editorial] as $profile) {
            self::signInAs($client, self::staff($profile->value . '@example.org', profiles: [$profile]));

            foreach ($paths as $path) {
                self::assertSame(403, $client->request('GET', $path)->getStatusCode(), $profile->value . ' ' . $path);
            }
        }
        self::signInAs($client, self::staff('second@example.org'));
        self::getContainer()->get(ModuleStates::class)->save('customers', false);

        foreach ($paths as $path) {
            self::assertSame(404, $client->request('GET', $path)->getStatusCode(), $path);
        }
    }

    /** A page of a customer must not read a whole table: every engine finds an address through an index. */
    public function testEveryEngineFindsAnAddressThroughAnIndex(): void
    {
        $this->client();
        // MariaDB plans no access for a unique value that is not there, so each table holds the address.
        $this->subscriber(self::CUSTOMER_ADDRESS);
        $this->enquiry(self::CUSTOMER_ADDRESS);
        $this->comment(self::CUSTOMER_ADDRESS);
        $db = self::db();
        $platform = $db->getDatabasePlatform();

        foreach (['contact_request' => ['email', 'idx_contact_request_address'], 'post_comment' => ['author_email', 'idx_comment_(address|email)'], 'newsletter_subscriber' => ['email', '.']] as $table => [$column, $index]) {
            // The subscription also names the plain column, which its unique index answers.
            $plain = 'newsletter_subscriber' === $table ? $column . ' = :address AND ' : '';
            $sql = 'SELECT status FROM ' . $table . ' WHERE ' . $plain . AddressMatch::condition($db, $column) . " AND status <> 'trash' LIMIT 100";

            if ($platform instanceof PostgreSQLPlatform) {
                // An empty table is read faster as a whole; the question here is whether an index can answer.
                $db->executeStatement('SET enable_seqscan = off');
            }
            $plan = json_encode($db->fetchAllAssociative(($platform instanceof SQLitePlatform ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN ') . $sql, ['address' => self::CUSTOMER_ADDRESS]), \JSON_THROW_ON_ERROR);

            match (true) {
                $platform instanceof SQLitePlatform     => self::assertMatchesRegularExpression('/SEARCH ' . $table . ' USING .*INDEX .*' . $index . '/', $plan),
                $platform instanceof PostgreSQLPlatform => self::assertStringNotContainsString('Seq Scan', $plan),
                default                                 => self::assertMatchesRegularExpression('/"possible_keys":"[^"]*' . $index . '/', $plan),
            };
        }

        if ($platform instanceof PostgreSQLPlatform) {
            $db->executeStatement('RESET enable_seqscan');
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['starter'] ?? false) ? parent::createKernel() : new PersonV4Kernel('test', true);
    }

    private function forRecord(string $kind, string $id): string
    {
        return '/api/admin/customers/for-record/' . $kind . '/' . $id;
    }

    private function signedInClient(bool $starter): Client
    {
        $client = self::createClient(['starter' => $starter], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('operator@example.org'));

        return $client;
    }

    private function client(): Client
    {
        $client = $this->signedInClient(starter: false);

        // Comments stand on Blog, which stands on Pages; a new installation has them off.
        foreach (['pages', 'blog', 'comments', 'newsletter', 'contact'] as $module) {
            self::getContainer()->get(ModuleStates::class)->save($module, true);
        }
        self::assertSame([true, true, true], array_map(self::getContainer()->get(ModuleGate::class)->isActive(...), array_column(self::AREAS, 0)));

        return $client;
    }

    private function customer(string $email, ?string $firstName = null, ?string $lastName = null): string
    {
        return self::customerWith($email, null, firstName: $firstName, lastName: $lastName)['customer'];
    }

    private function subscriber(string $email, string $status = 'confirmed'): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('newsletter_subscriber', ['id' => $id, 'email' => $email, 'locale' => 'en', 'text_version' => 'v1', 'status' => $status, 'mails_sent' => 0, 'created_at' => '2031-03-01 10:00:00']);

        return $id;
    }

    private function enquiry(string $email, string $status = 'new'): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('contact_request', ['id' => $id, 'name' => 'Jose', 'email' => $email, 'message' => 'Hello', 'locale' => 'en', 'status' => $status, 'ip_hash' => str_repeat('a', 64), 'content_hash' => str_repeat('b', 64), 'extra' => '[]', 'thread_order' => 0, 'created_at' => '2031-03-01 10:00:00', 'unread_reply' => 0, 'reply_warning' => 0]);

        return $id;
    }

    private function comment(?string $email, string $status = 'pending', string $kind = 'guest'): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('post_comment', ['id' => $id, 'post_id' => $id, 'post_title' => 'Post', 'locale' => 'en', 'author_kind' => $kind, 'author_name' => 'Jose', 'author_email' => $email, 'message' => 'Hello', 'content_hash' => str_repeat('c', 64), 'status' => $status, 'created_at' => '2031-03-01 10:00:00', 'status_at' => '2031-03-01 10:00:00']);

        return $id;
    }
}
