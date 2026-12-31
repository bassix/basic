<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SampleRows;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * Staff made a company of a customer and keep that to themselves (R-31-142, AK-31-43, #2860). Its only person sees a private
 * customer, so no answer of the area may tell the two apart. The same person, once private and once of such a company, sends the
 * same requests; the ids and the address are the same too, so the answers are compared byte by byte, except for times and for
 * ids that come into being on the way.
 */
#[Group('critical')]
final class HiddenCompanyTest extends ApiTestCase
{
    use CustomerAccounts;
    use SampleRows;
    use StaffAccounts;

    private const string EMAIL = 'carla@example.org';

    private const array IDS = ['customer' => '0190aaaa-0000-7000-8000-00000000c0c0', 'person' => '0190aaaa-0000-7000-8000-00000000b0b0', 'account' => '0190aaaa-0000-7000-8000-00000000a0a0'];

    /** Only staff see these. */
    private const string HIDDEN = 'hiddencanary';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
    }

    public function testEveryAnswerIsTheOneOfAPrivateCustomer(): void
    {
        self::customerWith('held@example.org');
        $answers = [];

        foreach ([false, true] as $company) {
            $this->carla($company);
            $me = $this->ask('GET', 'me');
            $version = json_decode($me['body'], true, 8, \JSON_THROW_ON_ERROR)['version'];
            $change = fn (array $customer, int $of = 0): array => $this->ask('PATCH', 'me', ['version' => $version + $of, 'customer' => $customer]);
            $address = ['lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'];
            $book = json_decode($this->ask('GET', 'addresses')['body'], true, 8, \JSON_THROW_ON_ERROR);
            $answers[] = [
                'me'                              => $me,
                'session'                         => $this->ask('GET', 'session'),
                'private, as shown'               => $change(['kind' => 'person']),
                'no name and no VAT id, as shown' => $change(['companyName' => null, 'vatId' => null]),
                'a company without a name'        => $change(['kind' => 'company']),
                // The hidden company has a name; asking for it must not go through.
                'only a VAT id'       => $change(['vatId' => 'DE123456789']),
                'a wrong VAT id'      => $change(['companyName' => 'Own Ltd', 'vatId' => 'DE1']),
                'private with a name' => $change(['kind' => 'person', 'companyName' => 'Own Ltd']),
                'a stale version'     => $change(['companyName' => 'Own Ltd'], 1),
                'the address book'    => $this->ask('GET', 'addresses'),
                // The version of a book is a number over what is seen (HolderVersion), the new id among it.
                'a new address'             => $this->unversioned($this->ask('POST', 'addresses', ['version' => $book['version']] + $address)),
                'a stale address'           => $this->unversioned($this->ask('POST', 'addresses', ['version' => $book['version']] + $address)),
                'the book with the new one' => $this->unversioned($this->ask('GET', 'addresses')),
                'the export'                => $this->ask('GET', 'export'),
                'the devices'               => $this->ask('GET', 'devices'),
                'a held address'            => $this->ask('POST', 'email', ['email' => 'held@example.org', 'password' => self::CUSTOMER_PASSWORD]),
                'nothing changed'           => $this->ask('GET', 'me'),
                // From here on it is their own company in both cases, and it can become private again.
                'a company of their own' => $change(['companyName' => 'Own Ltd']),
                'their company'          => $own = $this->ask('GET', 'me'),
                'private again'          => $this->ask('PATCH', 'me', ['version' => json_decode($own['body'], true, 8, \JSON_THROW_ON_ERROR)['version'], 'customer' => ['kind' => 'person']]),
                'private once more'      => $this->ask('GET', 'me'),
            ];
        }
        $this->assertAlike($answers);
        self::assertSame([200, 200, 200, 200, 422, 422, 422, 422, 409, 200, 201, 409, 200, 200, 200], array_column(\array_slice($answers[0], 0, 15), 'status'), 'The requests did what they are here for.');
        self::assertStringContainsString('"companyName":"Own Ltd"', $answers[0]['their company']['body']);
        self::assertSame('person', self::db()->fetchOne('SELECT kind FROM customer WHERE id = ?', [self::IDS['customer']]));
    }

    /** Every step is allowed: a company of their own, private again, the closing. Together they delete nothing of staff (R-31-101). */
    public function testMadePrivateAndClosedItLeavesTheHiddenAddressesToStaff(): void
    {
        $this->carla(true);
        $hidden = self::db()->fetchFirstColumn("SELECT id FROM customer_address WHERE customer_id = ? AND source = 'staff' AND shared_at IS NULL", [self::IDS['customer']]);
        self::assertCount(1, $hidden);

        foreach ([['companyName' => 'Own Ltd'], ['kind' => 'person']] as $customer) {
            $version = json_decode($this->ask('GET', 'me')['body'], true, 8, \JSON_THROW_ON_ERROR)['version'];
            self::assertSame(200, $this->ask('PATCH', 'me', ['version' => $version, 'customer' => $customer])['status']);
        }
        self::assertSame(204, $this->ask('POST', 'close', ['password' => self::CUSTOMER_PASSWORD])['status']);
        self::assertSame(['person', 'trash'], self::db()->fetchNumeric('SELECT kind, status FROM customer WHERE id = ?', [self::IDS['customer']]));
        self::assertSame($hidden, self::db()->fetchFirstColumn('SELECT id FROM customer_address WHERE customer_id = ?', [self::IDS['customer']]), 'Their own address is gone, the one they never saw is not.');
    }

    /** The company and its book stay (R-31-127), and neither the answers nor the mail say so. */
    public function testClosingTellsNothingOfTheCompany(): void
    {
        $answers = $mails = $left = [];

        foreach ([false, true] as $company) {
            $this->carla($company);
            $answers[] = [
                'a wrong password' => $this->ask('POST', 'close', ['password' => 'not the password of carla']),
                'closing'          => $this->ask('POST', 'close', ['password' => self::CUSTOMER_PASSWORD]),
                'session'          => $this->ask('GET', 'session'),
                'me'               => $this->ask('GET', 'me'),
                'sign-in'          => $this->answer(self::customerSignIn($this->client, self::EMAIL)),
                'a new password'   => $this->ask('POST', 'password/forgot', ['email' => self::EMAIL, 'hp' => ''] + self::forge(self::now(), self::now(), 'account-forgot')),
            ];
            $sent = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findBy(['occasion' => 'account-closed']);
            self::assertCount(1, $sent);
            $request = $sent[0]->payload()['request'] ?? null;
            self::assertIsArray($request);
            self::assertIsArray($request['fields']);
            $mails[] = array_diff_key(['fields' => array_diff_key($request['fields'], ['accountOwnerId' => true, 'closedAt' => true])] + $request, ['recordId' => true]);
            $left[] = [
                self::db()->fetchOne('SELECT status FROM customer WHERE id = ?', [self::IDS['customer']]),
                (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_address WHERE customer_id = ?', [self::IDS['customer']]),
                (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account WHERE id = ?', [self::IDS['account']]),
            ];
        }
        $this->assertAlike($answers);
        self::assertSame([422, 204, 200, 401, 401], array_column(\array_slice($answers[0], 0, 5), 'status'));
        self::assertEquals($mails[0], $mails[1]);
        self::assertSame([['trash', 0, 1], ['active', 2, 0]], $left);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** Carla with an own address, signed in; with the company everything that staff can hide lies around her. */
    private function carla(bool $company): void
    {
        $db = self::db();
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $db->executeStatement('UPDATE customer SET main_person_id = NULL, default_billing_address_id = NULL, default_shipping_address_id = NULL WHERE id = ?', [self::IDS['customer']]);

        foreach (['mail_intent' => 'address', 'remember_device' => 'user_id', 'invitation' => 'user_id', 'customer_account' => 'id', 'customer_contact' => 'customer_id', 'customer_person' => 'id', 'customer_address' => 'customer_id', 'customer' => 'id'] as $table => $column) {
            $db->delete($table, [$column => match (true) {
                'address' === $column                                => self::EMAIL,
                'user_id' === $column, 'customer_account' === $table => self::IDS['account'],
                'customer_person' === $table                         => self::IDS['person'],
                default                                              => self::IDS['customer'],
            }]);
        }
        $db->executeStatement('DELETE FROM customer_session');
        $db->executeStatement('DELETE FROM rate_limit_states');

        self::customerSample(self::EMAIL, person: ['id' => self::IDS['person'], 'first_name' => 'Carla', 'last_name' => null, 'profile_source' => 'customer', 'shared_at' => null], customer: ['id' => self::IDS['customer'], 'source' => 'customer', 'shared_at' => null, 'revision' => 3]);
        self::sample($db, 'customer_account', ['id' => self::IDS['account'], 'person_id' => self::IDS['person'], 'status' => 'active', 'deactivated_from' => null, 'password_hash' => self::getContainer()->get(PasswordHasher::class)->hash(\App\Core\Identity\Domain\PlainPassword::fromString(self::CUSTOMER_PASSWORD))]);
        self::sample($db, 'customer_address', ['id' => '0190aaaa-0000-7000-8000-00000000ad01', 'customer_id' => self::IDS['customer'], 'source' => 'customer', 'shared_at' => null, 'postal' => '{"lastName":"Customer","street":"Own Street 1","postalCode":"41542","city":"Dormagen","country":"DE"}']);

        if ($company) {
            $hidden = ['customer_id' => self::IDS['customer'], 'source' => 'staff', 'shared_at' => null];
            $db->update('customer', ['kind' => 'company', 'company_name' => self::HIDDEN . ' Ltd', 'vat_id' => 'DE999999999', 'source' => 'staff', 'revision' => 9], ['id' => self::IDS['customer']]);
            $address = self::sample($db, 'customer_address', ['postal' => '{"company":"' . self::HIDDEN . '","street":"1","city":"1","country":"DE"}'] + $hidden)['id'];
            $db->update('customer', ['default_billing_address_id' => $address, 'default_shipping_address_id' => $address], ['id' => self::IDS['customer']]);
            self::sample($db, 'customer_contact', ['person_id' => null, 'kind' => 'email', 'value' => self::HIDDEN . '@example.org', 'label' => self::HIDDEN] + $hidden);
            self::sample($db, 'customer_contact', ['person_id' => self::IDS['person'], 'kind' => 'phone', 'value' => self::HIDDEN, 'label' => null] + $hidden);
        }
        self::assertSame(200, self::customerSignIn($this->client, self::EMAIL)->getStatusCode());
    }

    /**
     * @param array<string, mixed>|null $body
     *
     * @return array{status: int, headers: list<string>, body: string}
     */
    private function ask(string $method, string $path, ?array $body = null): array
    {
        return $this->answer($this->client->request($method, '/api/customer/' . $path, null === $body ? [] : [
            'headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => json_encode($body, \JSON_THROW_ON_ERROR),
        ]));
    }

    /** @return array{status: int, headers: list<string>, body: string} */
    private function answer(\Symfony\Contracts\HttpClient\ResponseInterface $response): array
    {
        $body = (string) preg_replace('~\d{4}-\d\d-\d\dT[\d:]+\+00:00~', 'TIME', $response->getContent(false));
        self::assertStringNotContainsStringIgnoringCase(self::HIDDEN, $body);
        self::assertStringNotContainsString('DE999999999', $body);
        $headers = array_keys($response->getHeaders(false));
        sort($headers);

        // Ids that came into being in between; the known ones stay.
        return ['status' => $response->getStatusCode(), 'headers' => $headers, 'body' => (string) preg_replace('~(?!0190aaaa)[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}~', 'ID', $body)];
    }

    /**
     * @param array{status: int, headers: list<string>, body: string} $answer
     *
     * @return array{status: int, headers: list<string>, body: string}
     */
    private function unversioned(array $answer): array
    {
        return ['body' => (string) preg_replace('~"(version|currentVersion)":\d+~', '"$1":0', $answer['body'])] + $answer;
    }

    /** @param list<array<string, array{status: int, headers: list<string>, body: string}>> $answers */
    private function assertAlike(array $answers): void
    {
        [$private, $company] = $answers;

        foreach ($private as $question => $answer) {
            self::assertSame($answer, $company[$question], $question);
        }
    }
}
