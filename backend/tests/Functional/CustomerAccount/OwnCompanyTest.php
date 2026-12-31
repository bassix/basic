<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The company of the signed-in person (#2860; plan 31, R-31-131 to R-31-133): what they see of what staff entered (AK-31-37), and
 * what they may change of it, alone and beside a colleague (AK-31-38).
 */
#[Group('critical')]
final class OwnCompanyTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const array PRIVATE = ['kind' => 'person', 'companyName' => null, 'vatId' => null, 'name' => 'Carla Customer'];

    private const array COMPANY = ['kind' => 'company', 'companyName' => 'Example Ltd', 'vatId' => 'GB123456789', 'name' => 'Example Ltd'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith('carla@example.org');
        self::signInAs($this->client, self::staff('operator@example.org'));
        self::assertSame(200, self::customerSignIn($this->client, 'carla@example.org')->getStatusCode());
    }

    public function testACompanyThatStaffEnterIsSeenOnlyWhileItIsShared(): void
    {
        $share = fn (int $revision): ResponseInterface => $this->byStaff('POST', '/share', ['revision' => $revision, 'personIds' => [], 'company' => true, 'contactIds' => [], 'addressIds' => []]);
        self::assertSame(200, $this->byStaff('PATCH', '', ['version' => 1, 'companyName' => 'Example Ltd', 'vatId' => 'GB123456789'])->getStatusCode());
        self::assertSame(self::PRIVATE, $this->me()['customer'], 'A private customer until staff share it.');
        self::assertStringNotContainsString('Example Ltd', $this->client->request('GET', '/api/customer/me')->getContent());

        self::assertSame(200, $share(2)->getStatusCode());
        self::assertSame(self::COMPANY, $this->me()['customer']);
        self::assertSame(200, $this->byStaff('PATCH', '', ['version' => 3, 'vatId' => 'GB999999999'])->getStatusCode());
        self::assertSame(self::PRIVATE, $this->me()['customer'], 'A staff edit hides it again.');
        self::assertSame(200, $share(4)->getStatusCode());
        self::assertSame('GB999999999', $this->me()['customer']['vatId']);

        // A new address of the person withdraws it: the mailbox may be somebody else's now (R-31-132).
        $moved = self::getContainer()->get(Transaction::class)->runWriting(fn (): bool => self::getContainer()->get(OwnProfile::class)->moveTo(new PersonId($this->carla['person']), 'carla.new@example.org'));
        self::assertTrue($moved);
        self::assertSame(self::PRIVATE, $this->me()['customer']);
    }

    public function testAPersonChangesTheKindByTheRulesOfStaff(): void
    {
        self::assertSame(self::COMPANY, $this->change(['companyName' => ' Example Ltd ', 'vatId' => 'gb 123-456.789'])->toArray()['customer']);
        self::assertSame(['company', 'customer', null], self::db()->fetchNumeric('SELECT kind, source, shared_at FROM customer WHERE id = ?', [$this->carla['customer']]));

        foreach ([[['vatId' => 'GB12'], 'vatId', 'vat_format'], [['companyName' => null], 'companyName', 'required'], [['kind' => 'person', 'companyName' => 'Other Ltd'], 'companyName', 'invalid'], [['kind' => 'club'], 'kind', 'invalid']] as [$body, $field, $code]) {
            $refused = $this->change($body);
            self::assertSame([422, [['field' => $field, 'code' => $code]]], [$refused->getStatusCode(), $refused->toArray(false)['violations']]);
        }
        self::assertSame(422, $this->change(['sharedAt' => null])->getStatusCode());
        self::assertSame(self::COMPANY, $this->me()['customer']);
        self::assertSame(self::PRIVATE, $this->change(['kind' => 'person'])->toArray()['customer'], 'Alone the company can become private, and both fields are empty then.');
    }

    /** Nobody is left without a customer: the colleague would be the second person of a private one. */
    public function testBesideAColleagueACompanyStaysOne(): void
    {
        $bruno = self::personBeside($this->carla['customer'], 'bruno@example.org', 'active');
        $before = self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [$this->carla['customer']]);
        $refused = $this->change(['kind' => 'person']);
        self::assertSame([409, 'state_conflict'], [$refused->getStatusCode(), $refused->toArray(false)['code']]);
        self::assertSame($before, self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [$this->carla['customer']]));

        // Only staff may change the shared fields until company permissions are available.
        self::assertSame(409, $this->change(['companyName' => 'Example Ltd'])->getStatusCode());
        self::assertSame($before, self::db()->fetchAssociative('SELECT * FROM customer WHERE id = ?', [$this->carla['customer']]));
        self::assertSame(200, $this->byStaff('PATCH', '', ['version' => 1, 'companyName' => 'Example Ltd'])->getStatusCode());
        self::assertSame(200, $this->byStaff('POST', '/share', ['revision' => 2, 'personIds' => [], 'company' => true, 'contactIds' => [], 'addressIds' => []])->getStatusCode());
        $view = self::getContainer()->get(OwnProfile::class)->of(new PersonId($bruno['person']));
        self::assertSame(['company', 'Example Ltd'], [$view?->kind, $view?->companyName]);

        // While staff hide the company nobody of it can tell that there is a colleague.
        self::db()->executeStatement("UPDATE customer SET source = 'staff', shared_at = NULL WHERE id = ?", [$this->carla['customer']]);
        self::assertSame([200, self::PRIVATE], [$this->change(['kind' => 'person'])->getStatusCode(), $this->me()['customer']]);
        self::assertSame('company', self::db()->fetchOne('SELECT kind FROM customer WHERE id = ?', [$this->carla['customer']]));
    }

    public function testTheCompanyBookAndSharedContactsBecomeReadOnlyButPersonalContactsStayWritable(): void
    {
        $post = function (string $area, array $fields): ResponseInterface {
            $path = '/api/customer/' . $area;
            $version = $this->client->request('GET', $path)->toArray()['version'];

            return $this->client->request('POST', $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => ['version' => $version] + $fields]);
        };
        $detail = ['kind' => 'phone', 'value' => '+49 2133 12345'];
        $id = $post('contacts', ['of' => 'customer'] + $detail)->toArray()['id'];
        self::personBeside($this->carla['customer'], 'guest@example.org');
        self::assertSame(409, $post('contacts', ['of' => 'customer'] + $detail)->getStatusCode());
        self::assertSame(409, $post('addresses', ['lastName' => 'Customer', 'street' => 'Home Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE'])->getStatusCode());
        $version = $this->client->request('GET', '/api/customer/contacts')->toArray()['version'];
        $refused = $this->client->request('DELETE', '/api/customer/contacts/' . $id, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => ['version' => $version]]);
        self::assertSame(409, $refused->getStatusCode());
        self::assertSame([$id], self::db()->fetchFirstColumn('SELECT id FROM customer_contact'));
        self::assertSame([], self::db()->fetchFirstColumn('SELECT id FROM customer_address'));
        self::assertSame(201, $post('contacts', ['of' => 'person'] + $detail)->getStatusCode());
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** @return array<string, mixed> */
    private function me(): array
    {
        return $this->client->request('GET', '/api/customer/me')->toArray();
    }

    /** @param array<string, mixed> $customer */
    private function change(array $customer): ResponseInterface
    {
        return $this->client->request('PATCH', '/api/customer/me', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/merge-patch+json'], 'body' => json_encode(['version' => $this->me()['version'], 'customer' => $customer], \JSON_THROW_ON_ERROR)]);
    }

    /** @param array<string, mixed> $body */
    private function byStaff(string $method, string $suffix, array $body): ResponseInterface
    {
        return $this->client->request($method, '/api/admin/customers/' . $this->carla['customer'] . $suffix, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
