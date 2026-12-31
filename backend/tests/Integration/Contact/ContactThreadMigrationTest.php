<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class ContactThreadMigrationTest extends KernelTestCase
{
    public function testLegacyRowsKeepContentAndReceiveOneCrossTableOrderAndAssignmentFacts(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $shared = DriverManager::getConnection($em->getConnection()->getParams());
        $manager = $shared->createSchemaManager();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261119110000::class))->getMigration()::class;
        $indexes = $this->sqliteIndexes($shared);
        // A schema diff would rebuild the table on SQLite and write the index on the address without its COLLATE NOCASE (#2871).
        $shared->executeStatement('ALTER TABLE contact_request DROP COLUMN thread_order');
        $before = $manager->introspectSchema();
        $editor = $before->edit();

        foreach (['contact_activity', 'contact_reply'] as $name) {
            self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM ' . $name));
            $editor->modifyTableByUnquotedName($name, static function (TableEditor $table) use ($name): void {
                foreach ('contact_activity' === $name ? ['order_key', 'assigned'] : ['order_key', 'answer', 'quoted'] as $column) {
                    $table->dropColumnByUnquotedName($column);
                }
                $table->dropIndexByUnquotedName('idx_' . $name . '_parent');
                $table->addIndex(Index::editor()->setUnquotedName('idx_' . $name . '_parent')->setUnquotedColumnNames('contact_id', 'created_at')->create());
            });
        }
        $diff = $manager->createComparator()->compareSchemas($before, $editor->create());

        foreach ($shared->getDatabasePlatform()->getAlterSchemaSQL($diff) as $sql) {
            $shared->executeStatement($sql);
        }

        try {
            $shared->insert('contact_request', ['id' => 'parent', 'name' => 'Visitor', 'email' => 'migration@example.invalid', 'subject' => null, 'message' => 'Original', 'locale' => 'en', 'status' => 'read', 'ip_hash' => 'ip', 'content_hash' => 'content', 'extra' => '[]', 'created_at' => '2026-11-19 12:00:00']);
            $shared->insert('contact_reply', ['id' => 'b', 'contact_id' => 'parent', 'subject' => 'Retained subject', 'message' => "Answer\n\n> Original", 'created_at' => '2026-11-19 12:00:00']);

            foreach (['a' => 'assignee', 'c' => null] as $id => $assignee) {
                $shared->insert('contact_activity', ['id' => $id, 'contact_id' => 'parent', 'kind' => 'assignment', 'message' => $assignee, 'created_at' => '2026-11-19 12:00:00']);
            }
            $this->migrate($shared, $class);
            self::assertSame([1, 3], array_map(intval(...), $shared->fetchFirstColumn('SELECT order_key FROM contact_activity ORDER BY id')));
            self::assertSame(3, (int) $shared->fetchOne("SELECT thread_order FROM contact_request WHERE id = 'parent'"));
            self::assertSame(2, (int) $shared->fetchOne('SELECT order_key FROM contact_reply'));
            self::assertSame([true, false], array_map(static fn (mixed $value): bool => (bool) $value, $shared->fetchFirstColumn('SELECT assigned FROM contact_activity ORDER BY id')));
            self::assertSame("Answer\n\n> Original", $shared->fetchOne('SELECT message FROM contact_reply'));
            self::assertNull($shared->fetchOne('SELECT answer FROM contact_reply'));

            foreach ([['contact_activity', ContactActivity::class], ['contact_reply', ContactReply::class], ['contact_request', ContactRequest::class]] as [$table, $entity]) {
                $metadata = $em->getClassMetadata($entity);
                $expected = new SchemaTool($em)->getSchemaFromMetadata([$metadata])->getTable($metadata->getTableName());
                self::assertTrue($manager->createComparator()->compareTables($manager->introspectTableByUnquotedName($table), $expected)->isEmpty());
            }
        } finally {
            if (!$manager->introspectTableByUnquotedName('contact_activity')->hasColumn('order_key')) {
                $this->migrate($shared, $class);
            }
            $shared->delete('contact_activity', ['contact_id' => 'parent']);
            $shared->delete('contact_reply', ['contact_id' => 'parent']);
            $shared->delete('contact_request', ['id' => 'parent']);
        }
        // Every later test of this worker reads the same database.
        self::assertSame($indexes, $this->sqliteIndexes($shared));
        $shared->close();
    }

    /** @return list<string> the indexes of the table as they were written, with what Doctrine does not read */
    private function sqliteIndexes(Connection $connection): array
    {
        if (!$connection->getDatabasePlatform() instanceof SQLitePlatform) {
            return [];
        }

        return array_map(strval(...), $connection->fetchFirstColumn("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'contact_request' AND sql IS NOT NULL ORDER BY name"));
    }

    /** @param class-string<\Doctrine\Migrations\AbstractMigration> $class */
    private function migrate(Connection $connection, string $class): void
    {
        $migration = new $class($connection, new NullLogger());
        $migration->up($connection->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $connection->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
    }
}
