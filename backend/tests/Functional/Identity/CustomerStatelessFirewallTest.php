<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\SecurityBundle\Security\FirewallConfig;
use Symfony\Bundle\SecurityBundle\Security\FirewallMap;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\RouterInterface;

#[Group('critical')]
final class CustomerStatelessFirewallTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAccountProbePathsUseTheStatefulFirewall(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $map = $container->get('security.firewall.map');
        self::assertInstanceOf(FirewallMap::class, $map);

        foreach ([
            '/api/account',
            '/api/account/',
            '/api/account/profile',
            '/api/account/register/',
            '/api/account/register.json',
            '/api/account/registerx',
            '/api/account/confirm/x',
            '/api/account/register%0A',
        ] as $path) {
            $firewall = $map->getFirewallConfig(Request::create($path, 'POST'));
            self::assertSame('staff', $firewall?->getName(), $path);
            self::assertFalse($firewall->isStateless(), $path);
        }
    }

    public function testEveryStatelessRouteUsesAStatelessFirewallAndAccountLinksDeclaresStatelessRoutes(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $map = $container->get('security.firewall.map');
        self::assertInstanceOf(FirewallMap::class, $map);

        foreach ($container->get(RouterInterface::class)->getRouteCollection() as $name => $route) {
            $stateless = true === $route->getDefault('_stateless');
            // This firewall names three literal paths; unrelated route parameters need no synthetic values.
            $path = $route->getPath();

            $methods = $route->getMethods();

            foreach ([] === $methods ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : $methods as $method) {
                $firewall = $map->getFirewallConfig(Request::create($path, $method));

                $context = $name . ': ' . $method . ' ' . $path;

                if ($stateless && $firewall instanceof FirewallConfig) {
                    self::assertTrue($firewall->isStateless(), $context);
                }

                if ('account_links' === $firewall?->getName()) {
                    self::assertTrue($stateless, $context);
                }
            }
        }
    }

    public function testAnonymousAccountRequestsInDebugModeNeverUseASession(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost']);
        $client->disableReboot();
        self::assertTrue(self::$kernel?->isDebug());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(\App\Core\Shared\Application\ModuleSettings::class)->save('customers', ['registration' => 'open']);

        foreach ([
            ['/api/account/register', 'register', ['email' => 'debug@example.org', 'locale' => 'en'], 202],
            ['/api/account/confirm/check', 'confirm', ['token' => 'unknown'], 410],
            ['/api/account/confirm', 'confirm', ['token' => 'unknown', 'password' => 'unused-password'], 410],
        ] as [$path, $purpose, $body, $status]) {
            $now = self::now();
            $response = $client->request('POST', $path, [
                'headers' => ['Origin' => 'http://localhost', 'Accept' => 'application/json'],
                'json'    => $body + ['hp' => ''] + self::forge($now, $now, $purpose),
            ]);
            self::assertSame($status, $response->getStatusCode(), $path);
            self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false), $path);
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
        self::assertSame(['pending'], self::db()->fetchFirstColumn('SELECT status FROM app_user'));
        self::assertSame(['account-confirm'], self::db()->fetchFirstColumn('SELECT occasion FROM mail_intent'));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        // One debug variant of the shared probe container; no bespoke kernel or fixture set per request.
        return new ProbeKernel('test', true);
    }
}
