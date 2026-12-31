<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Persistence;

use App\Core\Shared\Infrastructure\Persistence\MigrationMemory;
use Doctrine\Bundle\DoctrineBundle\Middleware\BacktraceDebugDataHolder;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;
use Doctrine\Migrations\AbstractMigration;
use Doctrine\Migrations\Event\MigrationsVersionEventArgs;
use Doctrine\Migrations\Metadata\MigrationPlan;
use Doctrine\Migrations\MigratorConfiguration;
use Doctrine\Migrations\Query\Query as MigrationQuery;
use Doctrine\Migrations\Version\Direction;
use Doctrine\Migrations\Version\ExecutionResult;
use Doctrine\Migrations\Version\Version;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Bridge\Doctrine\Middleware\Debug\Query;

#[Group('critical')]
final class MigrationMemoryTest extends TestCase
{
    #[DataProvider('modes')]
    public function testOnlyCompletedRealRunsReleaseSchemasWhileExecutionEvidenceSurvives(bool $dryRun, bool $skipped): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $migration = new class($db, new NullLogger()) extends AbstractMigration {
            public function up(Schema $schema): void
            {
                $this->addSql('SELECT 1');
            }
        };
        $version = new Version($migration::class);
        $plan = new MigrationPlan($version, $migration, Direction::UP);
        $result = new ExecutionResult($version, Direction::UP);
        $table = Table::editor()
            ->setUnquotedName('example')
            ->setColumns(Column::editor()->setUnquotedName('id')->setTypeName(Types::INTEGER)->create())
            ->create();
        $schema = Schema::editor()->addTable($table)->create();
        $sql = [new MigrationQuery('SELECT 1')];
        $result->setToSchema($schema);
        $result->setSql($sql);
        $result->setTime(1.0);
        $result->setSkipped($skipped);
        $plan->markAsExecuted($result);
        $queries = new BacktraceDebugDataHolder(['default']);
        $queries->addQuery('default', new Query('SELECT 1'));
        $configuration = new MigratorConfiguration()->setDryRun($dryRun);

        $listener = new MigrationMemory($queries);
        $event = new MigrationsVersionEventArgs($db, $plan, $configuration);

        if ($skipped) {
            $listener->onMigrationsVersionSkipped();
        } else {
            $listener->onMigrationsVersionExecuted($event);
        }

        $keepSchema = $dryRun || $skipped;
        self::assertSame($keepSchema ? [$schema->getTable('example')] : [], $result->getToSchema()->getTables());
        self::assertSame($sql, $result->getSql());
        self::assertSame(1.0, $result->getTime());
        self::assertSame($result, $plan->getResult());
        self::assertSame($skipped, $result->isSkipped());
        self::assertSame([], $queries->getData());
        $db->close();
    }

    /** @return iterable<string, array{bool, bool}> */
    public static function modes(): iterable
    {
        yield 'execute' => [false, false];

        yield 'dry run' => [true, false];

        yield 'skipped' => [false, true];
    }
}
