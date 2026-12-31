<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostCategory;
use App\Core\Blog\Domain\PostTranslation;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\AbstractSchemaManager;
use Doctrine\DBAL\Schema\Comparator;
use Doctrine\DBAL\Schema\SchemaConfig;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Query\Query;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use DoctrineMigrations\Core\Version20261126020000;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class ContentTrashMigrationTest extends KernelTestCase
{
    public function testPortableMigrationPreservesExistingContentAndRelationsWithAnActiveDefault(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $expected = new SchemaTool($em)->getSchemaFromMetadata(array_map($em->getClassMetadata(...), [Post::class, PostTranslation::class, PostCategory::class]));
        $legacy = $expected->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('trashed');
        })->create();
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(Version20261126020000::class))->getMigration()::class;
        $file = 'core/Version20261126020000.php';
        $source = file_get_contents(__DIR__ . '/../../../migrations/sqlite/' . $file);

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
            $sql = array_map(static fn (Query $query): string => $query->getStatement(), $migration->getSql());
            self::assertSame($platform->getAlterSchemaSQL($comparator->compareSchemas($legacy, $expected)), $sql);
            self::assertNotEmpty($sql);
        }

        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        try {
            foreach ($legacy->toSql(new SQLitePlatform()) as $sql) {
                $db->executeStatement($sql);
            }

            foreach (['page', 'post'] as $kind) {
                $db->insert('blog_post', ['id' => $kind, 'category_ids' => '["category-canary"]', 'tag_ids' => '["tag-canary"]', 'status' => 'page' === $kind ? 'draft' : 'published', 'published_at' => '2026-11-25 12:00:00', 'visible_until' => '2027-01-01 00:00:00', 'version' => 7, 'kind' => $kind, 'teaser_media_id' => 'media-canary']);
                $db->insert('blog_post_translation', ['id' => $kind, 'post_id' => $kind, 'locale' => 'en', 'title' => 'Retained ' . $kind, 'slug' => $kind, 'excerpt' => 'Retained excerpt', 'body_markdown' => 'Retained body', 'noindex' => 0, 'nofollow' => 1]);
                $db->insert('blog_post_category', ['post_id' => $kind, 'term_id' => 'category-canary']);
            }
            $before = [];

            foreach (['blog_post', 'blog_post_translation', 'blog_post_category'] as $table) {
                $before[$table] = $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');
            }
            $migration = new $class($db, new NullLogger());
            $migration->up($db->createSchemaManager()->introspectSchema());

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement());
            }

            foreach ($before as $table => $rows) {
                $after = $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY 1');

                if ('blog_post' === $table) {
                    self::assertSame([0, 0], array_column($after, 'trashed'));
                    $after = array_map(static fn (array $row): array => array_diff_key($row, ['trashed' => true]), $after);
                }
                self::assertSame($rows, $after, $table);
            }
            $db->insert('blog_post', ['id' => 'new', 'category_ids' => '[]', 'status' => 'draft']);
            self::assertSame(0, $db->fetchOne('SELECT trashed FROM blog_post WHERE id = ?', ['new']));
            $db->update('blog_post', ['trashed' => true], ['id' => 'new'], ['trashed' => ParameterType::BOOLEAN]);
            self::assertSame(1, $db->fetchOne('SELECT trashed FROM blog_post WHERE id = ?', ['new']));
            self::assertTrue($db->createSchemaManager()->createComparator()->compareTables($db->createSchemaManager()->introspectTableByUnquotedName('blog_post'), $expected->getTable('blog_post'))->isEmpty());
        } finally {
            $db->close();
        }
    }
}
