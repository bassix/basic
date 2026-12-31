<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Content\Infrastructure\Persistence\PublicationDrafts;
use App\Core\Fixtures\FixtureStatistics;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Synthetic acceptance volume only: 2,000 pages, three roots, six levels and seven languages. */
final class PublicationVolume
{
    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    /** Check the live destination, including worker suffixes, before any volume or category writes. */
    public static function requireDisposableDatabase(Connection $db, bool $generated): void
    {
        $database = self::databaseIdentity($db);
        $platform = $db->getDatabasePlatform();
        $pattern = $generated ? 'basic_n3_perf_[a-f0-9]{16}' : WorkerDatabase::SERVER_DATABASE;

        if ($platform instanceof SQLitePlatform) {
            $pattern = preg_quote(dirname(__DIR__, 2) . '/var/', '~') . ($generated ? $pattern . '\.sqlite' : 'test(?:-[0-9]+)?\.db');
        }

        if (1 !== preg_match('~^' . $pattern . '$~D', $database)) {
            throw new \RuntimeException('Unsafe publication fixture destination.');
        }

        if ($platform instanceof AbstractMySQLPlatform) {
            // Include indirect writes from services such as taxonomy and settings.
            $engines = $db->fetchAllKeyValue("SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");

            if (!isset($engines['page_category']) || array_any($engines, static fn ($engine): bool => 'InnoDB' !== $engine)) {
                throw new \RuntimeException('Unsafe publication fixture: all MariaDB tables must use InnoDB.');
            }
        }
    }

    /** SQLite's SQL database name is "main"; identify the actual generated file for the controlled runner. */
    public static function databaseIdentity(Connection $db): string
    {
        if ($db->getDatabasePlatform() instanceof SQLitePlatform) {
            foreach ($db->fetchAllAssociative('PRAGMA database_list') as $row) {
                if ('main' === $row['name'] && is_string($row['file'])) {
                    $file = realpath($row['file']);

                    if (false !== $file) {
                        return $file;
                    }
                }
            }

            throw new \RuntimeException('The generated SQLite database file is unavailable.');
        }

        return $db->getDatabase() ?? throw new \RuntimeException('The generated database name is unavailable.');
    }

    /** @return array{pageId:string,contentId:string,otherId:string,path:string} */
    public static function load(Connection $db, bool $preparePostgresStatistics = true): array
    {
        $target = Uuid::v7()->toRfc4122();
        $contentRows = $blockRows = $textRows = $snapshots = $states = [];
        $contentIds = $snapshotIds = [];

        for ($c = 0; $c < 6; ++$c) {
            $id = Uuid::v7()->toRfc4122();
            $contentIds[] = $id;
            $contentRows[] = ['id' => $id, 'name' => 'PRIVATE-PERFORMANCE-CONTENT-' . $c, 'search_name' => mb_strtolower('PRIVATE-PERFORMANCE-CONTENT-' . $c, 'UTF-8'), 'type' => 'section', 'updated_at' => '2031-03-04 10:00:00'];
            $blocks = [];

            for ($b = 0; $b < 10; ++$b) {
                $block = Uuid::v7()->toRfc4122();
                $texts = [];

                foreach (self::LOCALES as $locale) {
                    $texts[$locale] = [0 === $b ? 'heading' : 'body' => 'Public acceptance text ' . $locale . ' ' . $c . ' ' . $b];
                    $textRows[] = ['block_id' => $block, 'locale' => $locale, 'fields' => json_encode($texts[$locale], JSON_THROW_ON_ERROR)];
                }$blockRows[] = ['block_id' => $block, 'content_id' => $id, 'position' => $b, 'type' => 0 === $b ? 'x-pagelink' : 'text', 'type_version' => 1, 'shared' => 0 === $b ? json_encode(['target' => $target], JSON_THROW_ON_ERROR) : '[]', 'omitted_in' => '[]'];
                $blocks[] = ['id' => $block, 'type' => 0 === $b ? 'x-pagelink' : 'text', 'version' => 1, 'shared' => 0 === $b ? ['target' => $target] : [], 'translations' => $texts, 'omittedIn' => [], 'visibleFrom' => null, 'visibleUntil' => null];
            }

            foreach (self::LOCALES as $locale) {
                $snapshot = Uuid::v7()->toRfc4122();
                $snapshotIds[$id][$locale] = $snapshot;
                $own = array_map(static function (array $row) use ($locale): array {
                    $row['translations'] = [$locale => $row['translations'][$locale] ?? throw new \LogicException('A volume language must exist.')];

                    return $row;
                }, $blocks);
                $json = PublicationDrafts::json($own);
                $snapshots[] = ['id' => $snapshot, 'content_id' => $id, 'locale' => $locale, 'kind' => 'published', 'blocks' => $json, 'title' => '', 'slug' => '', 'excerpt' => '', 'body_markdown' => '', 'noindex' => false, 'nofollow' => false, 'digest' => hash('sha256', $json), 'created_at' => '2031-03-04 10:00:00'];
                $states[] = ['content_id' => $id, 'locale' => $locale, 'state' => 'published', 'draft_snapshot_id' => $snapshot, 'published_snapshot_id' => $snapshot, 'version' => 1];
            }
        }
        self::insert($db, 'content', $contentRows);
        self::insert($db, 'content_block', $blockRows);
        self::insert($db, 'content_block_text', $textRows);
        self::insert($db, 'content_snapshot', $snapshots);
        self::insert($db, 'content_language_state', $states);
        $nodes = $entries = $pages = $paths = $pageDetails = [];
        $pageIds = [];
        $number = 0;

        foreach (['nav:main' => 1000, 'nav:footer' => 500, 'test:n3-volume' => 500] as $root => $count) {
            self::insert($db, 'tree_key', [['tree_key' => $root, 'revision' => 1]]);
            $tree = [];

            for ($i = 0; $i < $count; ++$i) {
                $id = 1999 === $number + $i ? $target : Uuid::v7()->toRfc4122();
                $pageIds[$number + $i] = $id;
                $tree[] = ['id' => $id, 'children' => [], 'page' => $number + $i];
            }

            if ('nav:main' === $root) {
                $deep = array_shift($tree);

                for ($level = 4; $level >= 1; --$level) {
                    $deep = ['id' => Uuid::v7()->toRfc4122(), 'children' => [$deep], 'slug' => 'level-' . $level];
                }$tree = [['id' => Uuid::v7()->toRfc4122(), 'slug' => 'performance-group', 'children' => [$deep, ...$tree]]];
            }
            $cursor = 0;
            $walk = function (array $node, ?string $parent, int $sort, int $depth, string $prefix) use (&$walk, &$cursor, &$nodes, &$entries, &$pages, &$paths, &$pageDetails, $root): void {
                $id = $node['id'];
                $left = ++$cursor;
                $page = $node['page'] ?? null;
                $slug = null === $page ? $node['slug'] : 'performance-' . str_pad((string) $page, 4, '0', STR_PAD_LEFT);
                $path = '' === $prefix ? $slug : $prefix . '/' . $slug;

                foreach ($node['children'] as $i => $child) {
                    $walk($child, $id, $i, $depth + 1, $path);
                }$right = ++$cursor;
                $nodes[] = ['id' => $id, 'tree_key' => $root, 'parent_id' => $parent, 'sort_order' => $sort, 'lft' => $left, 'rgt' => $right, 'depth' => $depth];
                $title = null === $page ? 'Performance group' : 'Performance page ' . str_pad((string) $page, 4, '0', STR_PAD_LEFT);
                $labels = array_fill_keys(self::LOCALES, $title);
                $address = null === $page ? json_encode(['enabled' => true, 'mode' => 'overview', 'depth' => 'all_levels', 'slugs' => array_fill_keys(self::LOCALES, ['slug' => $slug, 'automatic' => false])], JSON_THROW_ON_ERROR) : null;
                $entries[] = ['id' => $id, 'labels' => json_encode($labels, JSON_THROW_ON_ERROR), 'target_type' => null === $page ? 'group' : 'managed', 'target_value' => null === $page ? '' : $id, 'visible' => true, 'new_tab' => false, 'address' => $address];

                if (null === $page) {
                    foreach (self::LOCALES as $locale) {
                        $paths[] = ['page_id' => null, 'entry_id' => $id, 'locale' => $locale, 'path' => $path, 'path_key' => hash('sha256', $path), 'current' => true];
                    }

                    return;
                }
                $pages[] = ['id' => $id, 'node_id' => $id, 'type' => 'page', 'version' => 1, 'updated_at' => '2031-03-04 10:00:00'];
                $pageDetails[] = ['id' => $id, 'title' => $title, 'slug' => $slug, 'path' => $path];
            };

            foreach ($tree as $i => $node) {
                $walk($node, null, $i, 0, '');
            }
            // Break the recursive capture so synthetic row arrays do not survive into timed reads.
            $walk = null;
            $number += $count;
        }

        // The nested-set walk finishes children first; immediate foreign keys require parents before children.
        usort($nodes, static fn (array $a, array $b): int => $a['depth'] <=> $b['depth']);

        foreach (['tree_node' => $nodes, 'navigation_entry' => $entries, 'page' => $pages, 'page_path' => $paths] as $table => $rows) {
            self::insert($db, $table, $rows);
        }
        unset($nodes, $entries, $pages, $paths, $rows, $tree, $node, $deep);

        // Bound the seven-language snapshots and placements to fifty pages per batch.
        foreach (array_chunk($pageDetails, 50) as $batch) {
            $translations = $paths = $placements = $pageSnapshots = $pageStates = $publicPlacements = [];

            foreach ($batch as ['id' => $id, 'title' => $title, 'slug' => $slug, 'path' => $path]) {
                foreach ($contentIds as $position => $content) {
                    $placements[] = ['page_id' => $id, 'content_id' => $content, 'zone' => 'main', 'position' => $position];
                }

                foreach (self::LOCALES as $locale) {
                    $translations[] = ['page_id' => $id, 'locale' => $locale, 'title' => $title, 'slug' => $slug, 'slug_automatic' => false, 'excerpt' => 'Public volume teaser', 'seo_title' => $title, 'meta_description' => 'Public volume description', 'noindex' => false, 'nofollow' => false, 'search_text' => $title];
                    $paths[] = ['page_id' => $id, 'entry_id' => null, 'locale' => $locale, 'path' => $path, 'path_key' => hash('sha256', $path), 'current' => true];
                    $fields = ['title' => $title, 'excerpt' => 'Public volume teaser', 'seoTitle' => $title, 'metaDescription' => 'Public volume description', 'noindex' => false, 'nofollow' => false, 'teaserMediaId' => null, 'publishedAt' => null];
                    $contents = [];

                    foreach ($contentIds as $position => $content) {
                        $contents[] = ['contentId' => $content, 'zone' => 'main', 'position' => $position, 'snapshotId' => $snapshotIds[$content][$locale]];
                        $publicPlacements[] = ['page_id' => $id, 'locale' => $locale, 'content_id' => $content];
                    }$snapshot = Uuid::v7()->toRfc4122();
                    $pageSnapshots[] = ['id' => $snapshot, 'page_id' => $id, 'locale' => $locale, 'kind' => 'published', 'fields' => PublicationDrafts::json($fields), 'contents' => PublicationDrafts::json($contents), 'digest' => hash('sha256', PublicationDrafts::json([$fields, $contents])), 'created_at' => '2031-03-04 10:00:00'];
                    $pageStates[] = ['page_id' => $id, 'locale' => $locale, 'state' => 'published', 'draft_snapshot_id' => $snapshot, 'published_snapshot_id' => $snapshot, 'version' => 1];
                }
            }

            foreach (['page_translation' => $translations, 'page_path' => $paths, 'page_content' => $placements, 'page_snapshot' => $pageSnapshots, 'page_language_state' => $pageStates, 'page_public_content' => $publicPlacements] as $table => $rows) {
                self::insert($db, $table, $rows);
            }
            unset($translations, $paths, $placements, $pageSnapshots, $pageStates, $publicPlacements, $rows);
        }
        unset($pageDetails, $batch);

        ListingVolume::load($db);
        self::placeListingBelowHome($db, $pageIds[500]);

        if ($preparePostgresStatistics) {
            new FixtureStatistics($db)->analyze();
        }

        return ['pageId' => $pageIds[999], 'contentId' => $contentIds[0], 'otherId' => $pageIds[1999], 'path' => 'performance-group/performance-0999'];
    }

    /** @param list<array<string,mixed>> $rows */
    public static function insert(Connection $db, string $table, array $rows): void
    {
        if ([] === $rows) {
            return;
        }$columns = array_keys($rows[0]);
        $tuple = '(' . implode(',', array_fill(0, count($columns), '?')) . ')';

        foreach (array_chunk($rows, 150) as $chunk) {
            $values = $types = [];

            foreach ($chunk as $row) {
                foreach ($columns as $column) {
                    $value = $row[$column];
                    $values[] = $value;
                    $types[] = is_bool($value) ? Types::BOOLEAN : (is_int($value) ? Types::INTEGER : Types::STRING);
                }
            }$db->executeStatement('INSERT INTO ' . $table . ' (' . implode(',', $columns) . ') VALUES ' . implode(',', array_fill(0, count($chunk), $tuple)), $values, $types);
        }
    }

    /** Reuse one synthetic page as a home above the 1,000-member listing; keep the volume size. */
    private static function placeListingBelowHome(Connection $db, string $home): void
    {
        $listing = $db->fetchAssociative("SELECT n.id,n.lft,n.rgt FROM tree_node n JOIN page p ON p.node_id = n.id WHERE p.type = 'listing'");

        if (false === $listing) {
            throw new \LogicException('The volume listing must exist.');
        }
        $left = (int) $listing['lft'];
        $right = (int) $listing['rgt'];
        $db->executeStatement('UPDATE tree_node SET lft = lft + 1,rgt = rgt + 1,depth = depth + 1 WHERE tree_key = ? AND lft >= ? AND rgt <= ?', ['nav:main', $left, $right], [Types::STRING, Types::INTEGER, Types::INTEGER]);
        $db->update('tree_node', ['tree_key' => 'nav:main', 'parent_id' => null, 'sort_order' => 2, 'lft' => $left, 'rgt' => $right + 2, 'depth' => 0], ['id' => $home]);
        $db->update('tree_node', ['parent_id' => $home], ['id' => $listing['id']]);
        $db->update('page_path', ['path' => '', 'path_key' => hash('sha256', '')], ['page_id' => $home]);
        $db->update('page_translation', ['slug' => ''], ['page_id' => $home]);
    }
}
