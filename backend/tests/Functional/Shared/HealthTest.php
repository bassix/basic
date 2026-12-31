<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Infrastructure\Config\DatabaseSelection;
use App\Core\Shared\Presentation\Api\PublicOrigin;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\FixedClock;
use App\Tests\Support\SettingsEdit;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractPlatform;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;

#[Group('critical')]
final class HealthTest extends ApiTestCase
{
    /** @var array<string, class-string<AbstractPlatform>> selected DB value => DBAL platform of that engine */
    private const array PLATFORMS = [
        'sqlite'   => SQLitePlatform::class,
        'mariadb'  => MariaDBPlatform::class,
        'postgres' => PostgreSQLPlatform::class,
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testInvalidPublicOriginReturns503AndNamesOnlyTheKey(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(PublicOrigin::class, new PublicOrigin('https://origin-canary.example:443'));
        $response = $client->request('GET', '/api/health', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(503);
        self::assertSame([
            'status'             => 'failed',
            'version'            => 'dev',
            'commit'             => 'dev',
            'database'           => 'ok',
            'queue'              => 'ok',
            'configurationError' => 'APP_PUBLIC_BASE_URL',
        ], $response->toArray(false));
        self::assertStringNotContainsString('origin-canary', $response->getContent(false));
        self::assertStringNotContainsString('origin-canary', json_encode($response->getHeaders(false), \JSON_THROW_ON_ERROR));
    }

    public function testHealthReportsTheSelectedDatabaseEngineAsReachable(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $response = $client->request('GET', '/api/health', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertResponseHeaderSame('content-type', 'application/json');

        // The engine selected with DB must be the engine the connection really talks to. DBAL picks a versioned
        // subclass per server version (for example MariaDB1010Platform), so the base class of the engine is checked,
        // and the platforms of all other engines must not match.
        $selected = DatabaseSelection::engine($_SERVER);
        $platform = self::getContainer()->get(Connection::class)->getDatabasePlatform();

        foreach (self::PLATFORMS as $engine => $platformClass) {
            if ($engine === $selected) {
                self::assertInstanceOf($platformClass, $platform, \sprintf('DB=%s, but the connection uses %s.', $selected, $platform::class));
            } else {
                self::assertNotInstanceOf($platformClass, $platform, \sprintf('DB=%s, but the connection uses the %s engine.', $selected, $engine));
            }
        }
        self::assertSame(
            ['status' => 'ok', 'version' => 'dev', 'commit' => 'dev', 'database' => 'ok', 'queue' => 'ok'],
            $response->toArray(),
        );
    }

    #[TestWith(['default', 3600])]
    #[TestWith(['media', 180])]
    public function testOneMessageWaitingOverFiveMinutesDegradesOnlyTheQueue(string $queue, int $lease): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $db = self::getContainer()->get(Connection::class);
        $now = new FixedClock()->now();
        $old = $now->modify('-2 hours');
        $put = static function (string $name, \DateTimeImmutable $available, ?\DateTimeImmutable $claimed = null) use ($db, $old): void {
            $db->insert('messenger_messages', [
                'queue_name' => $name, 'body' => 'private-message', 'headers' => 'private-header',
                'created_at' => $old, 'available_at' => $available, 'delivered_at' => $claimed,
            ], [
                'queue_name' => Types::STRING, 'body' => Types::TEXT, 'headers' => Types::TEXT,
                'created_at' => Types::DATETIME_IMMUTABLE, 'available_at' => Types::DATETIME_IMMUTABLE, 'delivered_at' => Types::DATETIME_IMMUTABLE,
            ]);
        };
        $read = static fn (): array => $client->request('GET', '/api/health', ['headers' => ['Accept' => 'application/json']])->toArray();
        $put('failed', $old);
        $put($queue, $now->modify('+1 hour'));
        $put($queue, $now->modify('-5 minutes'));
        $put($queue, $old, $now->modify("-$lease seconds"));
        self::assertSame('ok', $read()['queue']);

        $put($queue, $now->modify('-301 seconds'));
        $expected = ['status' => 'ok', 'version' => 'dev', 'commit' => 'dev', 'database' => 'ok', 'queue' => 'degraded'];
        self::assertSame($expected, $read());
        self::assertResponseStatusCodeSame(200);

        $db->delete('messenger_messages', ['queue_name' => $queue], ['queue_name' => Types::STRING]);
        $put($queue, $old, $old);
        self::assertSame($expected, $read(), 'An expired claim can be picked up again.');
    }

    /** R-95-18, AK-31-03: a backlog at the queue budget (a stopped worker) is `degraded` and does not fail the readiness. */
    public function testAQueueAtItsBudgetIsDegradedWithStatusOkAnd200(): void
    {
        $client = self::createClient();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetQueueMax: 2);
        $em->persist(MailIntent::queue('contact-operator', 'request-1', 'operator', 'office@example.org', [], new FixedClock()->now()));
        $em->flush();

        self::assertSame('ok', $client->request('GET', '/api/health', ['headers' => ['Accept' => 'application/json']])->toArray()['queue'], 'one queued intent below a budget of two');

        $em->persist(MailIntent::queue('contact-operator', 'request-2', 'operator', 'office@example.org', [], new FixedClock()->now()));
        $em->flush();
        $response = $client->request('GET', '/api/health', ['headers' => ['Accept' => 'application/json']]);

        self::assertResponseStatusCodeSame(200);
        self::assertSame(['status' => 'ok', 'database' => 'ok', 'queue' => 'degraded'], array_intersect_key($response->toArray(), ['status' => 0, 'database' => 0, 'queue' => 0]));
    }
}
