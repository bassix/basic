<?php

declare(strict_types=1);

namespace App\Tests\Functional\Content;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\ContentQueryCounter;
use App\Tests\Support\PublicationReadContract;
use App\Tests\Support\PublicationVolume;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

#[Group('content-v4')]
#[Group('serial')]
final class PublicationReadBudgetsTest extends ApiTestCase
{
    use PublicationReadContract;

    /** @return iterable<string, array{string, array<string, string|null>}> */
    public static function unsafeFixtures(): iterable
    {
        yield 'live database' => ['basic', ['page_category' => 'InnoDB']];

        yield 'missing inventory' => ['basic_test', []];

        yield 'persistent assignments' => ['basic_test', ['page_category' => 'MyISAM']];

        yield 'unknown engine elsewhere' => ['basic_test_2', ['page_category' => 'InnoDB', 'page' => null]];
    }

    /** @param array<string, string|null> $engines */
    #[DataProvider('unsafeFixtures')]
    public function testUnsafeFixtureIsRejectedBeforeWrites(string $name, array $engines): void
    {
        $db = $this->createMock(Connection::class);
        $db->method('getDatabasePlatform')->willReturn(new MariaDBPlatform());
        $db->method('getDatabase')->willReturn($name);
        $db->method('fetchAllKeyValue')->willReturn($engines);
        $db->expects($this->never())->method('executeStatement');
        $db->expects($this->never())->method('insert');
        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessageIs('basic' === $name ? 'Unsafe publication fixture destination.' : 'Unsafe publication fixture: all MariaDB tables must use InnoDB.');
        $this->publicationFixture($db, null);
    }

    public function testProjectTestDatabasesAreForRollbackFixturesOnly(): void
    {
        $db = self::createStub(Connection::class);
        $db->method('getDatabasePlatform')->willReturn(new PostgreSQLPlatform());
        $db->method('getDatabase')->willReturn('acme_test', 'acme_test_3', 'acme_test');
        PublicationVolume::requireDisposableDatabase($db, generated: false);
        PublicationVolume::requireDisposableDatabase($db, generated: false);

        $this->expectException(\RuntimeException::class);
        $this->expectExceptionMessageIs('Unsafe publication fixture destination.');
        PublicationVolume::requireDisposableDatabase($db, generated: true);
    }

    public function testPublicationPlansAcceptBoundReadsAndRejectDirectWrites(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $sql = ContentQueryCounter::planSql($db, 'SELECT id FROM page WHERE id = ?');
        self::assertNotEmpty($db->fetchAllAssociative($sql, ['00000000-0000-0000-0000-000000000000'], [\Doctrine\DBAL\Types\Types::STRING]));

        $this->expectException(\RuntimeException::class);
        ContentQueryCounter::planSql($db, 'DELETE FROM page');
    }

    public function testTheQaVolumeKeepsPublicReadsAndPrivateChoicesBounded(): void
    {
        // Shared CI hosts print timings; only the explicit controlled performance group asserts wall-clock limits.
        $this->assertPublicationReadContract(assertTimings: false);
    }
}
