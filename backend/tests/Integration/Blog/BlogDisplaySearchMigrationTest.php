<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\ParameterType;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Existing operator settings and post content survive the selected engine's view/search migrations. */
#[Group('critical')]
final class BlogDisplaySearchMigrationTest extends KernelTestCase
{
    use CommittedSettings;

    private const string VIEW = 'DoctrineMigrations\Core\Version20261108030900';
    private const string HOME = 'DoctrineMigrations\Core\Version20261111120000';
    private const string SEARCH = 'DoctrineMigrations\Core\Version20261108031400';
    private const string POST = '019abaaa-0000-7000-8000-000000000091';
    private const string TRANSLATION = '019abaaa-0000-7000-8000-000000000092';

    public function testLegacyRowsGetGridAndUnicodeSearchWithoutChangingContent(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM settings'));
        $this->commitSettings($shared, 50);
        $shared->insert('blog_post', ['id' => self::POST, 'category_ids' => '[]', 'tag_ids' => '[]', 'version' => 7, 'status' => 'draft']);
        $shared->insert('blog_post_translation', [
            'id'            => self::TRANSLATION, 'post_id' => self::POST, 'locale' => 'de',
            'title'         => 'ÜBER 100%_unchanged', 'slug' => 'migration-example', 'excerpt' => 'Retained excerpt',
            'body_markdown' => '**Retained source**', 'seo_title' => 'Retained SEO', 'meta_description' => null,
            'noindex'       => false, 'nofollow' => false,
        ], ['noindex' => ParameterType::BOOLEAN, 'nofollow' => ParameterType::BOOLEAN]);

        try {
            // a later migration of the same table goes first: SQLite rebuilds the table on every step
            $this->migrate('down', self::HOME, $shared);
            $this->migrate('down', self::SEARCH, $shared);
            $this->migrate('down', self::VIEW, $shared);
            $settings = $shared->fetchAssociative('SELECT * FROM settings');
            $translation = $shared->fetchAssociative('SELECT * FROM blog_post_translation WHERE id = ?', [self::TRANSLATION]);
            self::assertIsArray($settings);
            self::assertIsArray($translation);
            self::assertArrayNotHasKey('blog_view', $settings);
            self::assertArrayNotHasKey('search_text', $translation);

            $this->migrate('up', self::VIEW, $shared);
            $this->migrate('up', self::SEARCH, $shared);
            $this->migrate('up', self::HOME, $shared);
            $afterSettings = $shared->fetchAssociative('SELECT * FROM settings');
            $afterTranslation = $shared->fetchAssociative('SELECT * FROM blog_post_translation WHERE id = ?', [self::TRANSLATION]);
            self::assertIsArray($afterSettings);
            self::assertIsArray($afterTranslation);
            self::assertSame('grid', $afterSettings['blog_view']);
            self::assertSame("über 100%_unchanged\nmigration-example", $afterTranslation['search_text']);
            unset($afterSettings['blog_view'], $afterTranslation['search_text'], $settings['home_page_id'], $afterSettings['home_page_id']);

            self::assertSame($settings, $afterSettings);
            self::assertSame($translation, $afterTranslation);
            self::assertSame(7, (int) $shared->fetchOne('SELECT version FROM blog_post WHERE id = ?', [self::POST]));
        } finally {
            if (!$shared->createSchemaManager()->introspectTableByUnquotedName('settings')->hasColumn('blog_view')) {
                $this->migrate('up', self::VIEW, $shared);
            }

            if (!$shared->createSchemaManager()->introspectTableByUnquotedName('blog_post_translation')->hasColumn('search_text')) {
                $this->migrate('up', self::SEARCH, $shared);
            }

            if (!$shared->createSchemaManager()->introspectTableByUnquotedName('settings')->hasColumn('home_page_id')) {
                $this->migrate('up', self::HOME, $shared);
            }
            $shared->executeStatement('DELETE FROM blog_post_translation WHERE id = ?', [self::TRANSLATION]);
            $shared->executeStatement('DELETE FROM blog_post WHERE id = ?', [self::POST]);
            $shared->executeStatement('DELETE FROM settings');
            $shared->close();
        }
    }

    private function migrate(string $direction, string $version, Connection $shared): void
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version($version))->getMigration()::class;
        $migration = new $class($shared, new NullLogger());
        $before = $shared->createSchemaManager()->introspectSchema();
        $schema = clone $before;

        if ('up' === $direction) {
            $migration->up($schema);
        } else {
            $migration->down($schema);
        }
        self::assertTrue($shared->createSchemaManager()->createComparator()->compareSchemas($before, $schema)->isEmpty());

        foreach ($migration->getSql() as $query) {
            $shared->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
    }
}
