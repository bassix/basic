<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Newsletter\Domain\Subscriber;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\AbstractSchemaManager;
use Doctrine\DBAL\Schema\Comparator;
use Doctrine\DBAL\Schema\SchemaConfig;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class SubscriberNameMigrationTest extends KernelTestCase
{
    public function testLegacyRowSurvivesAndNamedSubscriberReloadsWithPortableOfflineDeltas(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Subscriber::class)]);
        $column = $expected->getTable('newsletter_subscriber')->getColumn('name');
        self::assertFalse($column->getNotnull());
        self::assertSame(120, $column->getLength());
        self::assertSame('string', $column->getTypeName());
        $legacy = $expected->edit()->modifyTableByUnquotedName('newsletter_subscriber', static function (\Doctrine\DBAL\Schema\TableEditor $table): void {
            $table->dropColumnByUnquotedName('name');
        })->create();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\Core\Version20261125033000'))->getMigration()::class;
        $file = 'core/Version20261125033000.php';
        $source = file_get_contents(__DIR__ . '/../../../migrations/sqlite/' . $file);

        // The identical migrations emit each platform's nullable string(120) delta without a server connection.
        foreach (['mariadb' => new MariaDBPlatform(), 'postgresql' => new PostgreSQLPlatform(), 'sqlite' => new SQLitePlatform()] as $engine => $platform) {
            self::assertSame($source, file_get_contents(__DIR__ . '/../../../migrations/' . $engine . '/' . $file));
            $connection = self::createStub(Connection::class);
            $manager = self::createStub(AbstractSchemaManager::class);
            $comparator = new Comparator($platform);
            $manager->method('createComparator')->willReturn($comparator);
            $manager->method('createSchemaConfig')->willReturn(new SchemaConfig());
            $connection->method('createSchemaManager')->willReturn($manager);
            $connection->method('getDatabasePlatform')->willReturn($platform);
            $migration = new $class($connection, new NullLogger());
            $migration->up($legacy);
            self::assertSame($platform->getAlterSchemaSQL($comparator->compareSchemas($legacy, $expected)), array_map(static fn (\Doctrine\Migrations\Query\Query $query): string => $query->getStatement(), $migration->getSql()));
            self::assertNotEmpty($migration->getSql());
        }

        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        try {
            foreach ($legacy->toSql(new SQLitePlatform()) as $sql) {
                $db->executeStatement($sql);
            }
            $db->insert('newsletter_subscriber', ['id' => 'legacy', 'email' => 'legacy@example.invalid', 'locale' => 'en', 'text_version' => 'v', 'status' => 'pending', 'mails_sent' => 0, 'created_at' => '2026-11-25 00:00:00']);
            $migration = new $class($db, new NullLogger());
            $migration->up($db->createSchemaManager()->introspectSchema());

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement());
            }
            self::assertSame([['email' => 'legacy@example.invalid', 'name' => null]], $db->fetchAllAssociative('SELECT email, name FROM newsletter_subscriber'));
            self::assertTrue($db->createSchemaManager()->createComparator()->compareTables($db->createSchemaManager()->introspectTableByUnquotedName('newsletter_subscriber'), $expected->getTable('newsletter_subscriber'))->isEmpty());
        } finally {
            $db->close();
        }
        $subscriber = new Subscriber('01900000-0000-7000-8000-000000001705', 'named@example.invalid', 'en', 'v', new \DateTimeImmutable());
        $subscriber->changeName('  Migration Canary 李  ');
        $em->persist($subscriber);
        $em->flush();
        $em->clear();
        self::assertSame('Migration Canary 李', $em->find(Subscriber::class, $subscriber->id)?->name());
    }
}
