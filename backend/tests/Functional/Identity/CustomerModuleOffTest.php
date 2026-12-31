<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleGate;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;

#[Group('critical')]
final class CustomerModuleOffTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testDirectoryCannotCreateOrEditWhileCustomersIsOff(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff('operator@example.org'));
        $path = '/api/admin/customer-records';
        $options = ['headers' => ['Origin' => 'http://localhost'], 'json' => ['companyName' => 'OffCanary']];
        self::assertSame(404, $client->request('POST', $path, $options)->getStatusCode());
        self::assertSame(404, $client->request('PATCH', $path . '/00000000-0000-7000-8000-000000000001', $options)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'));
        self::assertSame(200, $client->request('GET', $path)->getStatusCode());
        $item = ['id' => '00000000-0000-7000-8000-000000000066', 'version' => 1];

        $persons = $path . '/' . $item['id'] . '/persons';
        $one = $persons . '/' . $item['id'];

        foreach ([['GET', $persons], ['POST', $persons], ['PATCH', $one], ['POST', $one . '/main'], ['DELETE', $one]] as [$method, $url]) {
            self::assertSame(404, $client->request($method, $url, 'GET' === $method ? [] : $options)->getStatusCode());
        }

        foreach ([$path, '/api/admin/legacy-customers'] as $prefix) {
            self::assertSame(404, $client->request('POST', $prefix . '/' . $item['id'] . '/number', ['json' => ['version' => 1, 'customerNumber' => 'X-4']] + $options)->getStatusCode());

            foreach (['trash', 'delete', 'restore'] as $action) {
                $uri = $prefix . '/bulk/' . $action;
                $response = $client->request('POST', $uri, ['json' => ['items' => [$item]]] + $options);

                if ('restore' === $action) {
                    self::assertSame(404, $response->getStatusCode(), $uri);

                    continue;
                }
                self::assertSame(200, $response->getStatusCode(), $uri);
                self::assertSame('not_found', $response->toArray()['results'][0]['code'], $uri);
            }
        }
    }

    public function testPlatformSignInDoesNotGrantAdministrationWhenCustomersIsOff(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $id = self::staff('customer@example.org', profiles: [Profile::Customer]);
        self::assertFalse(self::getContainer()->get(ModuleGate::class)->isActive('customers'));
        $actions = self::getContainer()->get(PermissionCatalog::class)->actionsFor(Profile::Customer);
        self::assertContains('account.access', $actions);
        self::assertNotContains('admin.access', $actions);

        foreach (['login' => 401, 'account-login' => 200] as $entry => $expected) {
            $response = $client->request(
                'POST',
                '/api/login',
                [
                    'headers' => [
                        'Origin'       => 'http://localhost',
                        'Content-Type' => 'application/json',
                    ],
                    'json' => [
                        'email'    => 'customer@example.org',
                        'password' => self::PASSWORD,
                        'hp'       => '',
                    ] + self::forge(
                        self::now(),
                        self::now(),
                        $entry
                    ),
                ]
            );
            self::assertSame($expected, $response->getStatusCode());

            if (200 === $expected) {
                self::assertSame($id, $client->request('GET', '/api/me')->toArray()['id']);
                self::assertSame(403, $client->request('GET', '/api/admin/users')->getStatusCode());

                continue;
            }
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
            self::assertNull(self::db()->fetchOne('SELECT last_login_at FROM app_user WHERE id = ?', [$id]));
        }

        foreach (['/api/account', '/api/account/unknown/deep'] as $path) {
            self::assertSame(404, $client->request('GET', $path)->getStatusCode());

            foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
                self::assertSame(403, $client->request($method, $path)->getStatusCode());
                self::assertSame(404, $client->request($method, $path, [
                    'headers' => ['Origin' => 'http://localhost'], 'json' => [],
                ])->getStatusCode());
            }
        }

        foreach (['/api/account/comments', '/api/account/comments/unknown/deep'] as $path) {
            foreach (['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
                self::assertSame(404, $client->request($method, $path)->getStatusCode());
            }
        }
    }
}
