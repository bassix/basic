<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class ContactImportMigrationTest extends KernelTestCase
{
    public function testRecoveryHasItsOwnEndAndRollbackKeepsLiveProgress(): void
    {
        self::bootKernel();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261223161700::class))->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $em = self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class);
        $tables = new \Doctrine\ORM\Tools\SchemaTool($em)->getSchemaFromMetadata([
            $em->getClassMetadata(\App\Core\Contact\Domain\ContactImportCursorRecord::class),
            $em->getClassMetadata(\App\Core\Contact\Domain\ContactRequest::class),
            $em->getClassMetadata(\App\Core\Contact\Domain\ContactReply::class),
            $em->getClassMetadata(\App\Core\Mail\Domain\MailIntent::class),
        ]);

        foreach ($tables->toSql($db->getDatabasePlatform()) as $sql) {
            $db->executeStatement($sql);
        }
        $db->insert('contact_import_cursor', ['source_key' => str_repeat('a', 64), 'updated_at' => '2026-01-01 00:00:00', 'last_uid' => 50000, 'imported_count' => 4, 'unmatched_count' => 33, 'failure_count' => 22]);

        foreach (['down', 'up', 'up', 'down'] as $step => $direction) {
            $migration = new $class($db, new NullLogger());
            $schema = $db->createSchemaManager()->introspectSchema();

            if ('up' === $direction) {
                $migration->up($schema);
            } else {
                $migration->down($schema);
            }

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }

            if (1 === $step) {
                $db->executeStatement('ALTER TABLE contact_import_cursor DROP COLUMN history_failed');
                $db->executeStatement('ALTER TABLE contact_reply DROP COLUMN automatic');
                $db->executeStatement('ALTER TABLE contact_request DROP COLUMN reply_updated_at');
            }

            if (2 === $step) {
                $current = $db->createSchemaManager()->introspectSchema();
                self::assertTrue($current->getTable('contact_import_cursor')->hasColumn('history_failed'));
                self::assertTrue($current->getTable('contact_reply')->hasColumn('automatic'));
                self::assertTrue($current->getTable('contact_reply')->hasIndex('uniq_contact_inbound_uid'));
                self::assertTrue($current->getTable('contact_request')->hasColumn('reply_updated_at'));
                self::assertTrue($current->getTable('mail_intent')->hasIndex('idx_mail_message_id'));
                self::assertSame([50000, 4, 0, 0, 0, 50000], $db->fetchNumeric('SELECT last_uid, imported_count, unmatched_count, failure_count, history_uid, history_end FROM contact_import_cursor'));
                $db->executeStatement('UPDATE contact_import_cursor SET last_uid = 50001');
            }
        }
        self::assertSame([50001, 4, 0, 0], $db->fetchNumeric('SELECT last_uid, imported_count, unmatched_count, failure_count FROM contact_import_cursor'));
    }
}
