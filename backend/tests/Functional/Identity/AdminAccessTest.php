<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\Api\ProbeAdminRecord;
use App\Tests\Support\ProbeAdminRecordProvider;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * R-95-35a, R-32-32: the action guard in front of the admin API. A probe resource declares `users.read` (ROLE_ADMIN
 * only) and is served by a spy provider; two probe routes declare no action or one the catalog does not know.
 */
#[Group('critical')]
final class AdminAccessTest extends ApiTestCase
{
    use StaffAccounts;

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function setUp(): void
    {
        ProbeAdminRecordProvider::$calls = 0;
    }

    /** @return iterable<string, array{string, string}> */
    public static function adminRoutes(): iterable
    {
        yield 'item' => ['GET', ProbeKernel::ROUTE_ADMIN_RECORDS . '/7'];

        yield 'collection' => ['GET', ProbeKernel::ROUTE_ADMIN_RECORDS];

        yield 'percent-encoded path' => ['GET', '/api/%61dmin/_probe/records'];

        yield 'route without action' => ['GET', ProbeKernel::ROUTE_ADMIN_UNCATALOGUED];

        yield 'unknown action' => ['GET', ProbeKernel::ROUTE_ADMIN_UNKNOWN_ACTION];
    }

    #[DataProvider('adminRoutes')]
    public function testAnAnonymousRequestIs401BeforeAnyProviderRuns(string $method, string $path): void
    {
        $response = $this->client()->request($method, $path);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('{"type":"about:blank","title":"Unauthorized","status":401,"detail":"Authentication is required for this resource."}', $response->getContent(false));
        self::assertSame(0, ProbeAdminRecordProvider::$calls);
    }

    /** @return iterable<string, array{Profile}> */
    public static function profilesWithoutUsersRead(): iterable
    {
        yield 'editorial' => [Profile::Editorial];

        yield 'contact service' => [Profile::Contact];
    }

    #[DataProvider('profilesWithoutUsersRead')]
    public function testADeniedActionIs403WithoutDataAndWithoutReading(Profile $profile): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('erik@example.org', profiles: [$profile]));

        foreach ([ProbeKernel::ROUTE_ADMIN_RECORDS . '/7', ProbeKernel::ROUTE_ADMIN_RECORDS] as $path) {
            $response = $client->request('GET', $path);

            self::assertSame(403, $response->getStatusCode(), $path);
            self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
            self::assertSame(self::FORBIDDEN, $response->getContent(false), 'Only the generic problem, no resource field.');
        }
        self::assertSame(0, ProbeAdminRecordProvider::$calls);
    }

    public function testTheGrantedActionReadsAndAnswers(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('anna@example.org'));

        $response = $client->request('GET', ProbeKernel::ROUTE_ADMIN_RECORDS . '/7');

        self::assertSame(200, $response->getStatusCode());
        self::assertSame(['id' => '7', 'secret' => ProbeAdminRecord::CANARY], $response->toArray());
        self::assertSame(1, ProbeAdminRecordProvider::$calls);
    }

    public function testARememberedOperatorIsForbiddenWithoutLosingTheSession(): void
    {
        $client = $this->client();
        self::staff('remembered-contact@example.org', profiles: [Profile::Contact]);
        $credentials = self::credentials('remembered-contact@example.org', override: ['remember' => true]);
        $response = $client->request('POST', '/api/login', [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'],
            'json'    => $credentials,
        ]);
        self::assertSame(200, $response->getStatusCode());
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');

        foreach ([ProbeKernel::ROUTE_ADMIN_RECORDS, '/api/admin/media-folders'] as $path) {
            $response = $client->request('GET', $path);

            self::assertSame(403, $response->getStatusCode(), $path);
            self::assertSame(self::FORBIDDEN, $response->getContent(false));
            self::assertContains('no-store', explode(', ', $response->getHeaders(false)['cache-control'][0]));
        }

        self::assertSame(0, ProbeAdminRecordProvider::$calls);
        $me = $client->request('GET', '/api/me');
        self::assertSame(200, $me->getStatusCode());
        self::assertSame('remembered-contact@example.org', $me->toArray()['email']);
    }

    public function testARouteWithoutACataloguedActionIsLockedEvenForAnAdmin(): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('anna@example.org'));

        foreach ([ProbeKernel::ROUTE_ADMIN_UNCATALOGUED, ProbeKernel::ROUTE_ADMIN_UNKNOWN_ACTION] as $path) {
            $response = $client->request('GET', $path);

            self::assertSame(403, $response->getStatusCode(), $path);
            self::assertSame(self::FORBIDDEN, $response->getContent(false));
        }
    }

    /** @return iterable<string, array{Profile}> */
    public static function profiles(): iterable
    {
        foreach (Profile::cases() as $profile) {
            yield $profile->value => [$profile];
        }
    }

    #[DataProvider('profiles')]
    public function testMePermissionsAreTheCatalogRowOfTheProfile(Profile $profile): void
    {
        $client = $this->client();
        self::signInAs($client, self::staff('erik@example.org', profiles: [$profile]));

        $me = $client->request('GET', '/api/me');

        self::assertSame(200, $me->getStatusCode());
        self::assertSame(self::getContainer()->get(PermissionCatalog::class)->actionsFor($profile), $me->toArray()['permissions']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    private function client(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }
}
