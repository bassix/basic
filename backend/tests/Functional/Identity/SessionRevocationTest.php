<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\Service\ResetInterface;

/**
 * R-32-30, R-32-38: two sessions of one account, served by two separate kernels (own containers, entity managers and
 * user providers; only the database is shared, as between two PHP instances). A raised security version or a
 * deactivation, written straight to the table, ends both at their next request, in whichever kernel it arrives.
 */
#[Group('critical')]
final class SessionRevocationTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @var list<KernelInterface> */
    private array $kernels = [];

    #[\Override]
    protected function tearDown(): void
    {
        foreach ($this->kernels as $kernel) {
            $container = $kernel->getContainer();
            $kernel->shutdown();

            if ($container instanceof ResetInterface) {
                $container->reset();
            }
        }
        $this->kernels = [];
        unset($container, $kernel);
        parent::tearDown();
        gc_collect_cycles();
    }

    /** @return iterable<string, array{string}> */
    public static function accessChanges(): iterable
    {
        yield 'security version raised' => ['UPDATE app_user SET security_version = security_version + 1 WHERE id = ?'];

        yield 'account deactivated' => ["UPDATE app_user SET status = 'deactivated' WHERE id = ?"];

        yield 'account trashed' => ["UPDATE app_user SET prior_status = status, status = 'trash', security_version = security_version + 1 WHERE id = ?"];
    }

    #[DataProvider('accessChanges')]
    public function testAnAccessChangeEndsEverySessionInEveryInstance(string $change): void
    {
        $id = self::staff('anna@example.org');
        [$a, $b] = [$this->instance(), $this->instance()];
        $sessionA = $this->signIn($a);
        $sessionB = $this->signIn($b);
        self::assertNotSame($sessionA, $sessionB);

        // Each session is valid in both instances: the session store is the database, not the process.
        foreach ([[$a, $sessionA], [$b, $sessionA], [$a, $sessionB], [$b, $sessionB]] as [$instance, $session]) {
            self::assertSame(200, $this->me($instance, $session), 'Valid before the change.');
        }

        self::db()->executeStatement($change, [$id]);

        self::assertSame(401, $this->me($b, $sessionA), 'Session A ends in instance B.');
        self::assertSame(401, $this->me($a, $sessionB), 'Session B ends in instance A.');
        self::assertSame(401, $this->me($a, $sessionA));
        self::assertSame(401, $this->me($b, $sessionB));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id IN (?, ?)', [$sessionA, $sessionB]), 'Both rows are destroyed.');
    }

    /** A second kernel next to the test's own; it keeps its entity manager across requests (no reboot). */
    private function instance(): KernelBrowser
    {
        $kernel = self::createKernel();
        $kernel->boot();
        $this->kernels[] = $kernel;
        $browser = new KernelBrowser($kernel, ['HTTPS' => 'on', 'HTTP_HOST' => 'localhost']);
        $browser->disableReboot();

        return $browser;
    }

    private function signIn(KernelBrowser $browser): string
    {
        $browser->request('POST', '/api/login', server: ['HTTP_ORIGIN' => 'http://localhost', 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], content: json_encode(self::credentials('anna@example.org'), \JSON_THROW_ON_ERROR));
        self::assertSame(200, $browser->getResponse()->getStatusCode());
        $cookie = $browser->getCookieJar()->get(LoginTest::COOKIE, '/', 'localhost');
        self::assertInstanceOf(Cookie::class, $cookie);
        $browser->getCookieJar()->clear();

        return $cookie->getValue();
    }

    private function me(KernelBrowser $browser, string $session): int
    {
        $browser->getCookieJar()->set(new Cookie(LoginTest::COOKIE, $session, null, '/', 'localhost', true));
        $browser->request('GET', '/api/me', server: ['HTTP_ACCEPT' => 'application/json']);
        $browser->getCookieJar()->clear();

        return $browser->getResponse()->getStatusCode();
    }
}
