<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Fixtures\FixtureStatistics;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractPlatform;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class FixtureStatisticsTest extends TestCase
{
    #[DataProvider('platforms')]
    public function testOnlyPostgreSqlReceivesOneAnalyze(AbstractPlatform $platform, int $statements): void
    {
        $connection = self::createMock(Connection::class);
        $connection->expects(self::once())->method('getDatabasePlatform')->willReturn($platform);
        $connection->expects(self::exactly($statements))->method('executeStatement')->with('ANALYZE')->willReturn(0);

        new FixtureStatistics($connection)->analyze();
    }

    public function testAnOuterDriverTransactionCannotBeCommittedByAnalyze(): void
    {
        $native = self::createStub(\PDO::class);
        $native->method('inTransaction')->willReturn(true);
        $connection = self::createMock(Connection::class);
        $connection->method('getDatabasePlatform')->willReturn(new MariaDBPlatform());
        $connection->method('getNativeConnection')->willReturn($native);
        $connection->expects(self::never())->method('fetchFirstColumn');
        $connection->expects(self::never())->method('fetchAllNumeric');
        new FixtureStatistics($connection)->analyze();
    }

    #[DataProvider('transactions')]
    public function testMariaDbAnalyzesQuotedTablesOnlyAfterCommit(bool $active): void
    {
        $connection = self::createMock(Connection::class);
        $connection->expects(self::once())->method('getDatabasePlatform')->willReturn(new MariaDBPlatform());
        $connection->expects(self::once())->method('isTransactionActive')->willReturn($active);
        $connection->expects($active ? self::never() : self::once())->method('fetchFirstColumn')->willReturn(['customer', 'project`table']);
        $connection->expects($active ? self::never() : self::once())->method('fetchAllNumeric')->with('ANALYZE TABLE `customer`, `project``table`')->willReturn([['customer', 'analyze', 'status', 'OK']]);
        new FixtureStatistics($connection)->analyze();
    }

    /** @return iterable<string, array{bool}> */
    public static function transactions(): iterable
    {
        yield 'transaction' => [true];

        yield 'committed' => [false];
    }

    /** @return iterable<string, array{AbstractPlatform, int}> */
    public static function platforms(): iterable
    {
        yield 'SQLite' => [new SQLitePlatform(), 0];

        yield 'MariaDB' => [new MariaDBPlatform(), 0];

        yield 'PostgreSQL' => [new PostgreSQLPlatform(), 1];
    }
}
