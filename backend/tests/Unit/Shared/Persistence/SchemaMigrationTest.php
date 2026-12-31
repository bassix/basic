<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Persistence;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;
use Doctrine\Migrations\AbstractMigration;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

/** The explicit-diff helper (way B): statements come out in call order, so a backfill after the diff sees the new column. */
#[Group('critical')]
final class SchemaMigrationTest extends TestCase
{
    private ?Connection $connection = null;

    public function testItCreatesATableAndRunsABackfillAfterTheDiff(): void
    {
        $this->execute($this->migration(static function (Schema $schema, callable $apply, callable $sql): void {
            $apply($schema, $schema->edit()->addTable(self::table('thing')->create())->create());
            $sql("INSERT INTO thing (id) VALUES ('a')");
        }));

        self::assertSame(['a'], $this->connection()->fetchFirstColumn('SELECT id FROM thing'));
    }

    public function testAnAddedColumnIsAvailableToAStatementThatFollowsTheDiff(): void
    {
        $this->connection()->executeStatement('CREATE TABLE thing (id VARCHAR(36) NOT NULL, PRIMARY KEY (id))');
        $this->connection()->executeStatement("INSERT INTO thing (id) VALUES ('a')");

        $this->execute($this->migration(static function (Schema $schema, callable $apply, callable $sql): void {
            $apply($schema, $schema->edit()->modifyTableByUnquotedName('thing', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()->setUnquotedName('flag')->setTypeName(Types::SMALLINT)->setDefaultValue(1)->create());
            })->create());
            $sql("UPDATE thing SET flag = 7 WHERE id = 'a'");
        }));

        self::assertSame(7, (int) $this->connection()->fetchOne('SELECT flag FROM thing'));
    }

    public function testItDropsATableAndAnUnchangedSchemaEmitsNothing(): void
    {
        $this->connection()->executeStatement('CREATE TABLE thing (id VARCHAR(36) NOT NULL, PRIMARY KEY (id))');

        $unchanged = $this->migration(static function (Schema $schema, callable $apply, callable $sql): void {
            $apply($schema, $schema->edit()->create());
        });
        $this->execute($unchanged);
        self::assertSame([], $unchanged->getSql());

        $this->execute($this->migration(static function (Schema $schema, callable $apply, callable $sql): void {
            $apply($schema, $schema->edit()->dropTableByUnquotedName('thing')->create());
        }));

        self::assertFalse($this->connection()->createSchemaManager()->tablesExist(['thing']));
    }

    private function connection(): Connection
    {
        return $this->connection ??= DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
    }

    /** @param non-empty-string $name */
    private static function table(string $name): TableEditor
    {
        return Table::editor()
            ->setUnquotedName($name)
            ->setColumns(Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create())
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create());
    }

    /** @param callable(Schema, callable(Schema, Schema): void, callable(string): void): void $up */
    private function migration(callable $up): SchemaMigration
    {
        return new class($this->connection(), $up) extends SchemaMigration {
            /** @param callable(Schema, callable(Schema, Schema): void, callable(string): void): void $body */
            public function __construct(Connection $connection, private $body)
            {
                parent::__construct($connection, new NullLogger());
            }

            public function up(Schema $schema): void
            {
                ($this->body)($schema, $this->applySchema(...), $this->addSql(...));
            }
        };
    }

    private function execute(AbstractMigration $migration): void
    {
        $migration->up($this->connection()->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $this->connection()->executeStatement($query->getStatement());
        }
    }
}
