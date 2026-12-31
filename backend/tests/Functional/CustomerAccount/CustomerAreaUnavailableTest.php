<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Infrastructure\Scheduler\TrashPendingRegistrationsTask;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;

/**
 * Plan 31, R-31-85 (AK-31-25): on the application as it ships, where `customer_account` is not available, every path
 * under `/api/customer/**` answers 404 before hashing, budgets or a session, and the sign-in of today is unchanged.
 * This test runs on the real kernel on purpose.
 */
#[Group('critical')]
final class CustomerAreaUnavailableTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEveryCustomerPathIsUnknown(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $hasher = new SpyPasswordHasher();
        self::getContainer()->set(PasswordHasher::class, $hasher);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerWith('carla@example.org');
        self::staff('staff@example.org');

        self::assertSame(404, self::customerSignIn($client, 'carla@example.org')->getStatusCode());
        self::assertSame(404, self::customerSignOut($client)->getStatusCode());

        foreach (['/api/customer', '/api/customer/', '/api/customer/session', '/api/customer/me', '/api/%63ustomer/session', '/api/customer/register'] as $path) {
            $response = $client->request('GET', $path);
            self::assertSame(404, $response->getStatusCode(), $path);
            self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false), $path);
        }
        // The console gives nobody a sign-in for an area that is not there.
        self::customerWith('guest@example.org', null);
        self::assertSame([1, '{"status":"unavailable"}'], self::grantAccount('guest@example.org', self::CUSTOMER_PASSWORD));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'));
        self::assertSame([], $hasher->verified, 'No password was checked.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')]);

        // The sign-in of today still starts a staff session under the staff cookie.
        $signedIn = $client->request('POST', '/api/login', ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'json' => self::credentials('staff@example.org')]);
        self::assertSame(200, $signedIn->getStatusCode());
        self::assertStringStartsWith('__Host-bx_session=', $signedIn->getHeaders()['set-cookie'][0]);
        self::assertSame([0, 1], [self::sessions('customer_session'), self::sessions('app_session')]);
        self::assertSame(404, $client->request('GET', '/api/customer/session')->getStatusCode(), 'Also for signed-in staff.');
    }

    /**
     * R-31-59: each session handler collects its expired rows only on requests of its own area. An area that was
     * switched off gets none, so the daily run deletes them, and with them the last ids of customers it kept.
     */
    public function testTheDailyRunDeletesTheExpiredSessionRowsOfAnAreaThatGetsNoRequest(): void
    {
        self::bootKernel();
        $now = time();

        foreach (['customer_session', 'app_session'] as $table) {
            foreach (['expired' => $now - 1, 'live' => $now + 600] as $session => $until) {
                self::db()->insert($table, ['sess_id' => $session, 'sess_data' => 'payload', 'sess_lifetime' => $until, 'sess_time' => $now - 43200], ['sess_data' => ParameterType::LARGE_OBJECT]);
            }
        }

        self::getContainer()->get(TrashPendingRegistrationsTask::class)();

        foreach (['customer_session', 'app_session'] as $table) {
            self::assertSame(['live'], self::db()->fetchFirstColumn('SELECT sess_id FROM ' . $table), $table);
        }
    }
}
