<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Presentation\Security\ActionMatrix;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TodayKernel;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;
use Symfony\Component\Uid\Uuid;

/**
 * One owner per method and path of the customer administration in both installations (plan 31, R-31-43, R-31-106;
 * #2506 INV-7, NEG-13): today's handlers while the customer area is unavailable, the person model while it is
 * available, each with the action and step-up of the design check.
 */
#[Group('critical')]
final class CustomerRouteModesTest extends ApiTestCase
{
    use StaffAccounts;

    private const array TODAY = [
        'GET /api/admin/customers'                  => ['customers.read', null],
        'GET /api/admin/customers/{id}'             => ['customers.read', null],
        'GET /api/admin/customers/{id}/addresses'   => ['customers.read', null],
        'GET /api/admin/customers/{id}/export'      => ['customers.read', null],
        'PATCH /api/admin/customers/{id}'           => ['customers.write', false],
        'DELETE /api/admin/customers/{id}'          => ['customers.delete', true],
        'POST /api/admin/customers/invitations'     => ['customers.invite', true],
        'POST /api/admin/customers/{id}/invite'     => ['customers.write', false],
        'POST /api/admin/customers/{id}/deactivate' => ['customers.write', false],
        'POST /api/admin/customers/{id}/reactivate' => ['customers.write', false],
        'POST /api/admin/customers/{id}/trash'      => ['customers.delete', true],
        'POST /api/admin/customers/{id}/restore'    => ['customers.delete', true],
        'POST /api/admin/customers/bulk/deactivate' => ['customers.write', false],
        'POST /api/admin/customers/bulk/reactivate' => ['customers.write', false],
        'POST /api/admin/customers/bulk/trash'      => ['customers.delete', true],
        'POST /api/admin/customers/bulk/restore'    => ['customers.delete', true],
        'POST /api/admin/customers/bulk/delete'     => ['customers.delete', true],
    ];

    private const array PERSON = [
        'GET /api/admin/customers'                                     => ['customers.read', null],
        'POST /api/admin/customers'                                    => ['customers.write', false],
        'GET /api/admin/customers/{id}'                                => ['customers.read', null],
        'PATCH /api/admin/customers/{id}'                              => ['customers.write', false],
        'DELETE /api/admin/customers/{id}'                             => ['customers.delete', true],
        'DELETE /api/admin/customers/{id}/persons/{personId}'          => ['customers.delete', true],
        'POST /api/admin/customers/{id}/trash'                         => ['customers.delete', true],
        'POST /api/admin/customers/{id}/restore'                       => ['customers.delete', true],
        'GET /api/admin/customers/{id}/addresses'                      => ['customers.read', null],
        'GET /api/admin/customers/{id}/related'                        => ['customers.read', null],
        'GET /api/admin/customers/for-record/{kind}/{id}'              => ['customers.read', null],
        'GET /api/admin/customers/{id}/export'                         => ['customers.read', null],
        'POST /api/admin/customers/{id}/addresses'                     => ['customers.write', false],
        'PATCH /api/admin/customers/{id}/addresses/{addressId}'        => ['customers.write', false],
        'DELETE /api/admin/customers/{id}/addresses/{addressId}'       => ['customers.write', false],
        'POST /api/admin/customers/{id}/addresses/{addressId}/default' => ['customers.write', false],
        'POST /api/admin/customers/{id}/share'                         => ['customers.write', false],
        'GET /api/admin/customers/{id}/contacts'                       => ['customers.read', null],
        'POST /api/admin/customers/{id}/contacts'                      => ['customers.write', false],
        'PATCH /api/admin/customers/{id}/contacts/{contactId}'         => ['customers.write', false],
        'DELETE /api/admin/customers/{id}/contacts/{contactId}'        => ['customers.write', false],
        // Served by the customer area, which owns sessions and devices (#2509).
        'POST /api/admin/customers/{id}/persons/{personId}/end-sessions' => ['customers.write', true],
        // So are invitation, resend, deactivation and reactivation (#2513); the first invitation needs the step-up (R-31-44).
        'POST /api/admin/customers/invitations'                           => ['customers.invite', true],
        'POST /api/admin/customers/{id}/persons/{personId}/invite'        => ['customers.invite', true],
        'POST /api/admin/customers/{id}/persons/{personId}/invite/resend' => ['customers.write', false],
        'POST /api/admin/customers/{id}/persons/{personId}/deactivate'    => ['customers.write', false],
        'POST /api/admin/customers/{id}/persons/{personId}/reactivate'    => ['customers.write', false],
        'POST /api/admin/customers/bulk/deactivate'                       => ['customers.write', false],
        'POST /api/admin/customers/bulk/reactivate'                       => ['customers.write', false],
        'POST /api/admin/customers/bulk/trash'                            => ['customers.delete', true],
        'POST /api/admin/customers/bulk/restore'                          => ['customers.delete', true],
        'POST /api/admin/customers/bulk/delete'                           => ['customers.delete', true],
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTodayTheAccountHandlersOwnEveryCustomerPath(): void
    {
        self::bootKernel(['person' => false]);
        self::assertSame($this->sorted(self::TODAY), $this->operations());
        self::assertSame(\App\Core\Identity\Presentation\Api\CustomerAccountProvider::class, $this->handler('GET', '/api/admin/customers'));
    }

    public function testWithTheCustomerAreaAvailableThePersonModelAndTheAreaOwnThePathsTheyCanServe(): void
    {
        self::bootKernel(['person' => true]);
        self::assertSame($this->sorted(self::PERSON), $this->operations());
        self::assertSame(\App\Core\Customers\Presentation\Api\Person\PersonProvider::class, $this->handler('GET', '/api/admin/customers'));
        $problems = self::getContainer()->get(ActionMatrix::class)->of(self::getContainer()->get(RouterInterface::class)->getRouteCollection())['problems'];
        // The probe kernel adds faulty routes of its own on purpose; none of the customer administration may be among them.
        self::assertSame([], array_values(array_filter($problems, static fn (string $problem): bool => str_contains($problem, '/api/admin/customers'))));
    }

    public function testTheDescriptionNamesTheOperationsOfTheModelThatIsServed(): void
    {
        foreach ([[false, self::TODAY], [true, self::PERSON]] as [$person, $table]) {
            self::ensureKernelShutdown();
            self::bootKernel(['person' => $person]);
            $api = self::getContainer()->get('api_platform.openapi.factory')->__invoke();
            $described = [];

            foreach ($api->getPaths()->getPaths() as $path => $item) {
                if (!str_starts_with($path, '/api/admin/customers')) {
                    continue;
                }

                foreach (['GET' => $item->getGet(), 'POST' => $item->getPost(), 'PUT' => $item->getPut(), 'PATCH' => $item->getPatch(), 'DELETE' => $item->getDelete()] as $method => $operation) {
                    if (null !== $operation) {
                        $described[] = $method . ' ' . $path;
                    }
                }
            }
            $expected = array_keys($table);
            sort($expected);
            sort($described);
            self::assertSame($expected, $described, $person ? 'The person model.' : 'The accounts of today.');

            $schemas = array_map(strval(...), array_keys(iterator_to_array($api->getComponents()->getSchemas() ?? new \ArrayObject())));
            $ofThePersonModel = array_values(array_filter($schemas, static fn (string $name): bool => str_starts_with($name, 'CustomerPerson')));

            if ($person) {
                self::assertContains('CustomerPerson', $schemas, 'The list refers to this schema by name; found: ' . implode(', ', $ofThePersonModel));
            } else {
                sort($ofThePersonModel);
                self::assertSame([
                    'CustomerPerson',
                    'CustomerPersonAddresses.CustomerAddressBook',
                    'CustomerPersonBulk',
                    'CustomerPersonContacts.CustomerContactBook',
                    'CustomerPersonForRecord',
                    'CustomerPersonList',
                    'CustomerPersonRelated',
                ], $ofThePersonModel);
                self::assertNotNull($api->getPaths()->getPath('/api/admin/customer-records')?->getGet());
            }
        }
    }

    public function testTheAccountOperationsOfTodayAreGoneWithThePersonModel(): void
    {
        $client = self::createClient(['person' => true], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('operator@example.org'));
        [$id, $person] = [Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()];
        $dates = ['created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00'];
        self::db()->insert('customer', ['id' => $id, 'kind' => 'person', 'source' => 'staff', 'status' => 'active', 'revision' => 1] + $dates);
        self::db()->insert('customer_person', ['id' => $person, 'customer_id' => $id, 'email' => 'guest@example.org', 'locale' => 'en', 'profile_source' => 'staff'] + $dates);
        self::db()->update('customer', ['main_person_id' => $person], ['id' => $id]);
        $users = (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user');
        $write = ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{"version":1,"email":"invited@example.org","items":[{"id":"' . $id . '","version":1}]}'];

        $at = '/' . $id . '/persons/' . $person;

        foreach (['/invitations', '/' . $id . '/invite', '/' . $id . '/deactivate', '/' . $id . '/reactivate', $at . '/invite', $at . '/invite/resend', $at . '/deactivate', $at . '/reactivate', $at . '/end-sessions', '/bulk/deactivate', '/bulk/reactivate'] as $suffix) {
            // The customer area owns these paths now and is not switched on here: 404, never a handler of today.
            self::assertSame(404, $client->request('POST', '/api/admin/customers' . $suffix, $write)->getStatusCode(), $suffix);
        }

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            if (str_starts_with($route->getPath(), '/api/admin/customers')) {
                self::assertStringStartsNotWith('App\\Core\\Identity\\', (string) $route->getDefault('_api_resource_class'), $name);
            }
        }

        $export = $client->request('GET', '/api/admin/customers/' . $id . '/export?version=1&scope=person')->toArray();
        self::assertSame(['staff', 'guest@example.org', 'staff', null], [$export['customer']['source'], $export['persons'][0]['email'], $export['persons'][0]['source'], $export['persons'][0]['account']], 'The export of the person model (#2511), not the one of today.');
        self::assertSame($users, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'), 'No invitation created an account of today.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        $row = self::db()->fetchAssociative('SELECT status, revision FROM customer WHERE id = ?', [$id]);
        self::assertSame(['active', 1], false === $row ? [] : array_values($row));
    }

    public function testACustomerOfTodayIsUnknownToThePersonModelAndTheOtherWayRound(): void
    {
        $client = self::createClient(['person' => true], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('operator@example.org'));
        $today = self::staff('today@example.org', profiles: [\App\Core\Identity\Domain\Profile::Customer]);
        self::assertSame(404, $client->request('GET', '/api/admin/customers/' . $today)->getStatusCode());
        self::assertSame(404, $client->request('GET', '/api/admin/customers/' . $today . '/export?version=1&scope=person')->getStatusCode());
        self::assertSame(0, $client->request('GET', '/api/admin/customers')->toArray()['total']);
        $headers = ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'];
        $conflict = $client->request('POST', '/api/admin/customers', ['headers' => $headers, 'json' => ['mainPerson' => ['email' => 'today@example.org']]]);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame($today, $conflict->toArray(false)['customerId']);
        self::assertSame('account', $conflict->toArray(false)['violations'][0]['code']);
        $created = $client->request('POST', '/api/admin/customers', ['headers' => $headers, 'json' => ['mainPerson' => ['email' => 'new@example.org']]]);
        self::assertSame(201, $created->getStatusCode());
        self::assertArrayNotHasKey('accountId', $created->toArray());
        self::assertArrayNotHasKey('accountId', $created->toArray()['mainPerson']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['person'] ?? null) ? new PersonKernel('test', true) : new TodayKernel('test', true);
    }

    /** @return array<string, array{string, ?bool}> action and step-up by "METHOD path" of every route below the customer administration */
    private function operations(): array
    {
        $found = [];

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $name => $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            if ('/api/admin/customers' !== $path && !str_starts_with($path, '/api/admin/customers/')) {
                continue;
            }

            foreach ($route->getMethods() as $method) {
                $key = $method . ' ' . $path;
                self::assertArrayNotHasKey($key, $found, 'Registered twice: ' . $key . ' (' . $name . ')');
                $fresh = $route->getDefault(ActionMatrix::FRESH);
                $found[$key] = [(string) $route->getDefault(ActionMatrix::ACTION), \is_bool($fresh) ? $fresh : null];
            }
        }

        return $this->sorted($found);
    }

    private function handler(string $method, string $path): ?string
    {
        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection()->all() as $route) {
            if ($path === (preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? '') && \in_array($method, $route->getMethods(), true)) {
                $operation = self::getContainer()->get('api_platform.metadata.resource.metadata_collection_factory')
                    ->create((string) $route->getDefault('_api_resource_class'))
                    ->getOperation((string) $route->getDefault('_api_operation_name'));

                $provider = $operation->getProvider();

                return \is_string($provider) ? $provider : null;
            }
        }

        return null;
    }

    /**
     * @param array<string, array{string, ?bool}> $operations
     *
     * @return array<string, array{string, ?bool}>
     */
    private function sorted(array $operations): array
    {
        ksort($operations);

        return $operations;
    }
}
