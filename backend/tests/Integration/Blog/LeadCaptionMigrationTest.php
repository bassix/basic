<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Version\Version;
use DoctrineMigrations\Core\Version20261228084200;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class LeadCaptionMigrationTest extends KernelTestCase
{
    public function testAnySavedCaptionBlocksAllDropsButNullColumnsCanBeRemoved(): void
    {
        $file = '/core/Version20261228084200.php';
        $root = __DIR__ . '/../../../migrations/';

        foreach (['mariadb', 'postgresql'] as $engine) {
            self::assertSame(file_get_contents($root . 'sqlite' . $file), file_get_contents($root . $engine . $file));
        }

        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version(Version20261228084200::class))->getMigration()::class;
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $tables = ['blog_post_translation', 'content_snapshot', 'page_translation'];

        foreach ($tables as $table) {
            $db->executeStatement('CREATE TABLE ' . $table . ' (id INTEGER PRIMARY KEY, teaser_caption TEXT)');
            $db->insert($table, ['id' => 1]);
        }

        $manager = $db->createSchemaManager();

        foreach ($tables as $table) {
            $db->update($table, ['teaser_caption' => 'Saved'], ['id' => 1]);
            $migration = new $class($db, new NullLogger());

            try {
                $migration->down($manager->introspectSchema());
                self::fail('Rollback would lose a caption in ' . $table);
            } catch (AbortMigration $error) {
                self::assertStringContainsString($table, $error->getMessage());
            }
            self::assertSame([], $migration->getSql());
            self::assertSame('Saved', $db->fetchOne('SELECT teaser_caption FROM ' . $table));
            $db->update($table, ['teaser_caption' => 'page_translation' === $table ? '' : null], ['id' => 1]);
        }

        $migration = new $class($db, new NullLogger());
        $migration->down($manager->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement());
        }

        foreach ($tables as $table) {
            self::assertSame([['id' => 1]], $db->fetchAllAssociative('SELECT * FROM ' . $table));
        }
    }
}
