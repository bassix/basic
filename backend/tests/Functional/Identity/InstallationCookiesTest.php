<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\SystemClock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Component\BrowserKit\CookieJar;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('critical')]
final class InstallationCookiesTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private CookieJar $jar;

    private ?string $previous;

    protected function setUp(): void
    {
        $this->previous = $_ENV['APP_COOKIE_SUFFIX'] ?? null;
        $this->jar = new CookieJar();
    }

    protected function tearDown(): void
    {
        if (null === $this->previous) {
            unset($_ENV['APP_COOKIE_SUFFIX']);
        } else {
            $_ENV['APP_COOKIE_SUFFIX'] = $this->previous;
        }
        parent::tearDown();
    }

    public function testInvalidSuffixStopsBoot(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageIsOrContains('APP_COOKIE_SUFFIX');
        $this->visit('-stage;path=/');
    }

    public function testTwoInstallationsShareOneBrowser(): void
    {
        foreach (['-dev', '-stage'] as $suffix) {
            $client = $this->visit($suffix);

            if ('-dev' === $suffix) {
                self::getContainer()->get(SettingsSeeder::class)->seed();
                self::customerAreaOn();
            }
            $staff = 'staff' . $suffix . '@example.org';
            $customer = 'customer' . $suffix . '@example.org';
            $name = '-dev' === $suffix ? 'Dev' : 'Stage';
            self::db()->update('app_user', ['display_name' => $name], ['id' => self::staff($staff)]);
            self::customerWith($customer, firstName: $name);
            self::assertSame(200, $client->request('POST', '/api/login', [
                'headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'],
                'json'    => self::credentials($staff, override: ['remember' => true]),
            ])->getStatusCode());
            self::assertSame(200, self::customerSignIn($client, $customer, override: ['remember' => true])->getStatusCode());
        }

        foreach (['-dev', '-stage'] as $suffix) {
            foreach (['session', 'customer', 'remember', 'customer_remember'] as $base) {
                $cookie = $this->jar->get('__Host-bx_' . $base . $suffix, '/', 'localhost');
                self::assertNotNull($cookie);
                self::assertSame([true, true, 'strict', '/'], [$cookie->isSecure(), $cookie->isHttpOnly(), $cookie->getSameSite(), $cookie->getPath()]);
            }
            $this->assertSignedIn($this->visit($suffix), '-dev' === $suffix ? 'Dev' : 'Stage');
        }

        $this->jar->expire('__Host-bx_session-dev', '/', 'localhost');
        $this->jar->expire('__Host-bx_customer-dev', '/', 'localhost');
        $dev = $this->visit('-dev');
        $this->assertSignedIn($dev, 'Dev');
        self::customerSignOut($dev);
        $dev->request('POST', '/api/logout', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertNull($this->jar->get('__Host-bx_remember-dev', '/', 'localhost'));
        self::assertNull($this->jar->get('__Host-bx_customer_remember-dev', '/', 'localhost'));
        $stage = $this->visit('-stage');
        $this->assertSignedIn($stage, 'Stage');
        $this->jar->expire('__Host-bx_session-stage', '/', 'localhost');
        $this->jar->expire('__Host-bx_customer-stage', '/', 'localhost');
        $this->assertSignedIn($this->visit('-stage'), 'Stage');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function assertSignedIn(Client $client, string $name): void
    {
        self::assertSame(['authenticated' => true, 'displayName' => $name], $client->request('GET', '/api/session')->toArray());
        self::assertSame(['authenticated' => true, 'displayName' => $name . ' Customer'], $client->request('GET', '/api/customer/session')->toArray());
    }

    private static function now(): int
    {
        return self::getContainer()->get(Clock::class)->now()->getTimestamp();
    }

    private function visit(string $suffix): Client
    {
        $_ENV['APP_COOKIE_SUFFIX'] = $suffix;
        $browser = new KernelBrowser(self::bootKernel(), cookieJar: $this->jar);
        $browser->disableReboot();
        self::getContainer()->set(Clock::class, new SystemClock());
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());

        return new Client($browser, ['base_uri' => '-dev' === $suffix ? 'https://localhost:10210' : 'https://localhost:20210', 'headers' => ['Accept' => 'application/json']]);
    }
}
