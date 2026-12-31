<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\RouteSamples;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;

#[Group('critical')]
final class CustomerReachesNoAdminTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEveryAdminRouteRefusesTheCustomerSessionWithoutResourceData(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $id = self::staff('customer-canary@example.org', profiles: [Profile::Customer]);
        self::signInAs($client, $id);

        // Every module is admin area as well, also one of a build-out; off, it would answer 404 before the session counts.
        foreach (self::getContainer()->get(ModuleGate::class)->all() as $module) {
            if ($module['available'] && !$module['active']) {
                self::getContainer()->get(ModuleStates::class)->save($module['id'], true);
            }
        }
        $tested = 0;

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            if (1 !== preg_match('~^/api/admin(?:/|$)~', $route->getPath())) {
                continue;
            }
            $path = RouteSamples::path($route);

            $methods = $route->getMethods();

            foreach ([] === $methods ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : $methods as $method) {
                // The v3 kernel hides comment replies before the action guard; privacy reads remain guarded.
                $hidden = str_starts_with($path, '/api/admin/comments/') && str_ends_with($path, '/replies');
                $expected = $hidden ? [
                    'type'   => 'about:blank',
                    'title'  => 'Not Found',
                    'status' => 404,
                    'detail' => 'The requested resource was not found.',
                ] : [
                    'type'   => 'about:blank',
                    'title'  => 'Forbidden',
                    'status' => 403,
                    'detail' => 'Access to this resource is not allowed.',
                ];
                $response = $client->request(
                    $method,
                    $path,
                    [
                        'headers' => [
                            'Origin'       => 'http://localhost',
                            'Content-Type' => 'application/json',
                        ],
                        'body' => '{}',
                    ]
                );
                self::assertSame($expected['status'], $response->getStatusCode(), $method . ' ' . $path);
                self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);

                if ('HEAD' !== $method) {
                    self::assertSame(
                        $expected,
                        $response->toArray(false),
                        $method . ' ' . $path
                    );
                }
                ++$tested;
            }
        }
        self::assertGreaterThan(100, $tested);
        $me = $client->request('GET', '/api/me')->toArray();
        self::assertSame($id, $me['id']);
        self::assertSame('customer-canary@example.org', $me['email']);
        self::assertSame(['ROLE_CUSTOMER'], $me['profiles']);
        self::assertSame([
            'account.access',
            'account.close',
            'account.export',
            'me.email',
            'me.password',
            'me.read',
            'me.update',
        ], $me['permissions']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }
}
