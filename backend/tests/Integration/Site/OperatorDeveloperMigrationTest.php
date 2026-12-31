<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Domain\Operator;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class OperatorDeveloperMigrationTest extends KernelTestCase
{
    public function testMigratedColumnsMatchMappingAndTheExpansionPreservesExistingRows(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $manager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Operator::class)])->getTable('operators');
        $actual = $manager->introspectTableByUnquotedName('operators');
        self::assertTrue($manager->createComparator()->compareTables($actual, $expected)->isEmpty(), 'Migrated operators must match the XML mapping.');

        // Exercise the expansion on an isolated legacy row; no shared schema or committed application data is changed.
        if (!$em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            return;
        }
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE operators (id SMALLINT NOT NULL PRIMARY KEY, legal_name VARCHAR(255) NOT NULL)');
        $db->insert('operators', ['id' => 1, 'legal_name' => 'Existing operator']);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\Core\Version20261119120000'))->getMigration()::class;
        $migration = new $class($db, new NullLogger());
        $migration->up($db->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement());
        }
        $row = $db->fetchAssociative('SELECT * FROM operators');
        self::assertIsArray($row);
        self::assertSame('Existing operator', $row['legal_name']);

        foreach (['developer_company', 'developer_street', 'developer_postal_code', 'developer_city', 'developer_country_code', 'developer_phone', 'developer_email', 'developer_url'] as $column) {
            self::assertArrayHasKey($column, $row);
            self::assertNull($row[$column]);
            self::assertFalse($actual->getColumn($column)->getNotnull());
        }
        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM operators'));
        $db->close();
    }
}
