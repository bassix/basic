<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Mail\Domain\MailDeliveryReport;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use DoctrineMigrations\Core\Version20261202220000;
use DoctrineMigrations\Core\Version20261204023000;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\ApplicationTester;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class SchemaDriftCheckTest extends KernelTestCase
{
    public function testMigratedSchemaPassesAndAnUnmappedUniqueIndexFailsWithoutChangingTheDatabase(): void
    {
        $application = new Application(self::bootKernel());
        $application->setAutoExit(false);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaBefore = $this->databaseSchema($em);
        $baseline = $this->dump($application);
        $check = $this->check($baseline);
        self::assertSame(0, $check->getExitCode(), $check->getErrorOutput());

        $report = $em->getClassMetadata(MailDeliveryReport::class);
        $table = $report->table;

        try {
            // Removing the deduplication contract from the mapping must not authorize its database index's removal.
            unset($report->table['uniqueConstraints']);
            $check = $this->check($this->dump($application));
            self::assertSame(1, $check->getExitCode());
            self::assertStringContainsString('mail_delivery_report', $check->getErrorOutput());
        } finally {
            $report->table = $table;
        }

        // XML driver cache warm-up can reorder metadata and therefore the proposed rebuild groups.
        self::assertEquals($schemaBefore, $this->databaseSchema($em), 'The check never executes its SQL.');
    }

    public function testSqliteRebuildGroupOrderCannotChangeTheVerdict(): void
    {
        $application = new Application(self::bootKernel());
        $application->setAutoExit(false);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);

        if (!$em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            return; // Server engines do not emit SQLite's documented rebuild noise.
        }
        // Initialize the command's migration-table exclusion before using the same schema tool directly.
        $this->dump($application);
        $metadata = $em->getMetadataFactory()->getAllMetadata();
        $tool = new SchemaTool($em);
        $forward = implode(";\n", $tool->getUpdateSchemaSql($metadata)) . ";\n";
        $reverse = implode(";\n", $tool->getUpdateSchemaSql(array_reverse($metadata))) . ";\n";
        self::assertNotSame($forward, $reverse, 'The regression must exercise different rebuild group orders.');

        foreach ([$forward, $reverse] as $dump) {
            $check = $this->check($dump);
            self::assertSame(0, $check->getExitCode(), $check->getErrorOutput());

            foreach ([true, false] as $driftFirst) {
                $drift = "DROP INDEX uniq_mail_delivery_report_hash;\n";
                $check = $this->check($driftFirst ? $drift . $dump : $dump . $drift);
                self::assertSame(1, $check->getExitCode());
                self::assertStringContainsString('uniq_mail_delivery_report_hash', $check->getErrorOutput());
                self::assertStringNotContainsString('Schema matches mapping', $check->getOutput());
            }
        }
    }

    public function testMimeDeclarationUpgradePreservesLongValuesAndOtherColumns(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $manager = $em->getConnection()->createSchemaManager();
        self::assertSame(255, $manager->introspectTableByUnquotedName('contact_attachment')->getColumn('mime')->getLength());

        if (!$em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            return; // Server engines already widened the declaration in Version20261113150000.
        }
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version(Version20261202220000::class);
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        try {
            $db->executeStatement('CREATE TABLE contact_attachment (id VARCHAR(36) PRIMARY KEY, mime VARCHAR(64) NOT NULL, payload TEXT NOT NULL)');
            $db->executeStatement('CREATE UNIQUE INDEX attachment_payload ON contact_attachment (payload)');
            $row = ['id' => 'attachment', 'mime' => str_repeat('m', 71), 'payload' => 'preserve-unknown-column'];
            $db->insert('contact_attachment', $row);
            $migration = new $class($db, new NullLogger());
            $migration->up($db->createSchemaManager()->introspectSchema());

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }
            $rollback = new $class($db, new NullLogger());
            $rollback->down($db->createSchemaManager()->introspectSchema());
            self::assertSame([], $rollback->getSql(), 'Rollback retains the corrected declaration without rebuilding the table.');
            self::assertSame($row, $db->fetchAssociative('SELECT * FROM contact_attachment'));
            $table = $db->createSchemaManager()->introspectTableByUnquotedName('contact_attachment');
            self::assertSame(255, $table->getColumn('mime')->getLength());
            self::assertTrue($table->hasIndex('attachment_payload'));
            self::assertSame('ok', $db->fetchOne('PRAGMA integrity_check'));
        } finally {
            $db->close();
        }
    }

    public function testDeviceUniquenessRepairPreservesRowsAndSkipsExistingConstraints(): void
    {
        self::bootKernel();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $version = new Version(Version20261204023000::class);
        $class = $factory->getMigrationRepository()->getMigration($version)->getMigration()::class;

        if ('sqlite' !== $_SERVER['DB']) {
            return; // The historical three-engine upgrade is covered by AccountDataMigrationTest.
        }

        foreach (['missing', 'constraint', 'index'] as $state) {
            $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

            try {
                $unique = 'constraint' === $state ? ', CONSTRAINT uniq_device_series UNIQUE (series)' : '';
                $tableDefinition = "id VARCHAR(36) NOT NULL PRIMARY KEY, entry VARCHAR(7) DEFAULT 'admin' NOT NULL, "
                    . 'series VARCHAR(88) DEFAULT NULL, payload TEXT NOT NULL' . $unique;
                $db->executeStatement('CREATE TABLE remember_device (' . $tableDefinition . ')');

                if ('index' === $state) {
                    $db->executeStatement('CREATE UNIQUE INDEX uniq_device_series ON remember_device (series)');
                }
                $rows = [
                    ['id' => 'staff', 'entry' => 'admin', 'series' => 'staff-series', 'payload' => 'preserve-staff'],
                    ['id' => 'customer', 'entry' => 'account', 'series' => 'customer-series', 'payload' => 'preserve-customer'],
                    ['id' => 'session', 'entry' => 'admin', 'series' => null, 'payload' => 'preserve-session'],
                ];

                foreach ($rows as $row) {
                    $db->insert('remember_device', $row);
                }
                $before = $db->fetchAllAssociative('SELECT * FROM remember_device ORDER BY id');
                $migration = new $class($db, new NullLogger());
                $migration->up($db->createSchemaManager()->introspectSchema());
                self::assertSame('missing' === $state, [] !== $migration->getSql(), $state);

                foreach ($migration->getSql() as $query) {
                    $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
                }
                self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM remember_device ORDER BY id'));
                $again = new $class($db, new NullLogger());
                $again->up($db->createSchemaManager()->introspectSchema());
                self::assertSame([], $again->getSql(), 'Already matching schemas emit no SQL.');
                $rollback = new $class($db, new NullLogger());
                $rollback->down($db->createSchemaManager()->introspectSchema());
                self::assertSame([], $rollback->getSql(), 'Rollback retains device-series uniqueness.');
                self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM remember_device ORDER BY id'));

                try {
                    $db->insert('remember_device', ['id' => 'duplicate', 'series' => 'staff-series', 'payload' => 'refuse']);
                    self::fail('Duplicate device selectors must be rejected.');
                } catch (UniqueConstraintViolationException) {
                    self::assertSame(3, (int) $db->fetchOne('SELECT COUNT(*) FROM remember_device'));
                }
            } finally {
                $db->close();
            }
        }
    }

    private function databaseSchema(EntityManagerInterface $em): Schema
    {
        $connection = $em->getConnection();
        $configuration = $connection->getConfiguration();
        $filter = $configuration->getSchemaAssetsFilter();
        // Include every table, also those excluded by ORM or the command's migration-table filter.
        $configuration->setSchemaAssetsFilter(static fn (): bool => true);

        try {
            return $connection->createSchemaManager()->introspectSchema();
        } finally {
            $configuration->setSchemaAssetsFilter($filter);
        }
    }

    private function dump(Application $application): string
    {
        $tester = new ApplicationTester($application);
        $status = $tester->run([
            'command'          => 'doctrine:schema:update',
            '--dump-sql'       => true,
            '--no-interaction' => true,
        ], ['capture_stderr_separately' => true]);
        self::assertSame(0, $status);

        return $tester->getDisplay();
    }

    private function check(string $dump): Process
    {
        $root = \dirname(__DIR__, 4);
        $process = new Process(
            [PHP_BINARY, $root . '/bin/check/schema-drift.php', $_SERVER['DB']],
            env: ['APP_ENV' => 'test', 'DB' => $_SERVER['DB'], 'DATABASE_URL' => $_SERVER['DATABASE_URL']],
        );
        $process->setInput($dump);
        $process->run();

        return $process;
    }
}
