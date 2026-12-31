<?php

declare(strict_types=1);

namespace App\Tests\Integration\Content;

use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePaths;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

#[Group('content-v4')]
final class EditorStorageTest extends KernelTestCase
{
    public function testFuturePurgeCompactsAllPlacementsAndKeepsTheRemainingContentAndPages(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $home = (string) $db->fetchOne('SELECT page_id FROM page_path WHERE locale = ? AND path = ?', ['en', '']);
        $intro = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ? AND position = 0', [$home]);
        $shared = (string) $db->fetchOne('SELECT content_id FROM page_content WHERE page_id = ? AND position = 1', [$home]);
        $db->update('content', ['trashed' => true], ['id' => $intro], ['trashed' => ParameterType::BOOLEAN]);
        $container->get(ContentStore::class)->purge($intro, 1);
        self::assertSame([['content_id' => $shared, 'position' => 0]], array_map(static fn (array $row): array => ['content_id' => $row['content_id'], 'position' => (int) $row['position']], $db->fetchAllAssociative('SELECT content_id, position FROM page_content WHERE page_id = ?', [$home])));
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM page'));
        self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM content'));
        self::assertSame(2, (int) $db->fetchOne('SELECT version FROM page WHERE id = ?', [$home]));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM content_block WHERE content_id = ?', [$intro]));
    }

    public function testPurgeRefusesActiveContentWithoutRemovingPlacements(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $id = (string) $db->fetchOne('SELECT id FROM content ORDER BY id');
        $before = $db->fetchAllAssociative('SELECT * FROM page_content ORDER BY page_id, position');

        try {
            $container->get(ContentStore::class)->purge($id, 1);
            self::fail('Active content cannot be purged.');
        } catch (Rejected $error) {
            self::assertSame('state_conflict', $error->getMessage());
        }
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page_content ORDER BY page_id, position'));
    }

    public function testTwoThousandPagesInSevenLanguagesUseBatchedPathStatements(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $root = 'nav:n2-batch';
        $rootEntry = Uuid::v7()->toRfc4122();
        $parentPage = Uuid::v7()->toRfc4122();
        $db->insert('tree_key', ['tree_key' => $root, 'revision' => 0]);
        $nodes = $entries = $pages = $translations = [];
        $locales = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

        for ($i = 0; $i < 2000; ++$i) {
            $entry = 0 === $i ? $rootEntry : Uuid::v7()->toRfc4122();
            $page = 0 === $i ? $parentPage : Uuid::v7()->toRfc4122();
            $nodes[] = [$entry, $root, 0 === $i ? null : $rootEntry, max(0, $i - 1), 0 === $i ? 1 : $i * 2, 0 === $i ? 4000 : $i * 2 + 1, 0 === $i ? 0 : 1];
            $entries[] = [$entry, '{"en":"Synthetic"}', 'managed', $page, true, false];
            $pages[] = [$page, $entry, 'page', '2031-01-01 00:00:00'];

            foreach ($locales as $locale) {
                $translations[] = [$page, $locale, 'Synthetic', 'node-' . $i . '-' . $locale, '', '', '', 'Synthetic'];
            }
        }
        $this->insert($db, 'tree_node', ['id', 'tree_key', 'parent_id', 'sort_order', 'lft', 'rgt', 'depth'], $nodes, [Types::STRING, Types::STRING, Types::STRING, Types::INTEGER, Types::INTEGER, Types::INTEGER, Types::INTEGER]);
        $this->insert($db, 'navigation_entry', ['id', 'labels', 'target_type', 'target_value', 'visible', 'new_tab'], $entries, [Types::STRING, Types::STRING, Types::STRING, Types::STRING, ParameterType::BOOLEAN, ParameterType::BOOLEAN]);
        $this->insert($db, 'page', ['id', 'node_id', 'type', 'updated_at'], $pages, array_fill(0, 4, Types::STRING));
        $this->insert($db, 'page_translation', ['page_id', 'locale', 'title', 'slug', 'excerpt', 'seo_title', 'meta_description', 'search_text'], $translations, array_fill(0, 8, Types::STRING));
        $kernel = self::$kernel;
        self::assertInstanceOf(ContentV4Kernel::class, $kernel);
        $kernel->queryCounter()->queries = 0;
        $container->get(PagePaths::class)->rebuild($parentPage);
        self::assertLessThanOrEqual(60, $kernel->queryCounter()->queries, 'The subtree rebuild must not return to one statement per page and language.');
        self::assertSame(14000, (int) $db->fetchOne('SELECT COUNT(*) FROM page_path'));
        self::assertSame($parentPage, $container->get(PagePaths::class)->resolve('de', 'node-0-de')?->pageId);
        self::assertNotNull($container->get(PagePaths::class)->resolve('it', 'node-0-it/node-1999-it'));
        $db->delete('page_translation', ['page_id' => $pages[1999][0], 'locale' => 'fr']);
        $container->get(PagePaths::class)->rebuild($parentPage);
        self::assertNull($container->get(PagePaths::class)->resolve('fr', 'node-0-fr/node-1999-fr'));
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param list<string> $columns
     * @param list<list<mixed>> $rows
     * @param list<string|ParameterType> $types */
    private function insert(Connection $db, string $table, array $columns, array $rows, array $types): void
    {
        foreach (array_chunk($rows, 100) as $chunk) {
            $values = $bindings = [];

            foreach ($chunk as $row) {
                array_push($values, ...$row);
                array_push($bindings, ...$types);
            }
            $db->executeStatement('INSERT INTO ' . $table . ' (' . implode(', ', $columns) . ') VALUES ' . implode(', ', array_fill(0, \count($chunk), '(' . implode(', ', array_fill(0, \count($columns), '?')) . ')')), $values, $bindings);
        }
    }
}
