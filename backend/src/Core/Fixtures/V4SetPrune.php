<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\TrustedPageWriter;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Obsolete ownership stays durable until all independent prune transactions succeed. */
final readonly class V4SetPrune
{
    public function __construct(
        private Connection $db,
        private V4SetRecords $ownership,
        private TrustedPageWriter $writer,
        private StructureEntries $structure,
        private PagePaths $paths,
    ) {
    }

    /** @param array<string, string> $obsolete
     * @param array<string, string> $deferred
     *
     * @return array<string, string> */
    public function run(DemoSet $set, array $obsolete, array $deferred): array
    {
        $retiring = array_values($obsolete);
        $obsolete = array_diff_key($obsolete, $deferred);
        $messages = [];
        $parents = $this->ids($set, $obsolete, 'e');
        $query = V4PageRows::NOTICE_ROWS
            . 'WHERE n.parent_id IN (?) AND n.id NOT IN (?) ORDER BY n.tree_key,n.lft,t.locale';
        $children = $this->db->fetchAllAssociative($query, [$parents, $parents], [ArrayParameterType::STRING, ArrayParameterType::STRING]);

        foreach (V4PageRows::noticeLabels($children) as $id => $labels) {
            $messages['child:' . $id] = 'Foreign child ' . json_encode($labels, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE) . ' (' . $id . ')'
                . ' stays moved up because its former set parent was removed.';
        }

        // Drop obsolete content while its page targets still exist; no live target content is touched.
        foreach ($this->ids($set, $obsolete, 'c') as $id) {
            $this->writer->removeContent($id);
        }
        $ids = $this->ids($set, $obsolete, 'p');
        $query = 'SELECT p.id,n.tree_key FROM page p JOIN tree_node n ON n.id = p.node_id '
            . 'WHERE p.id IN (?) ORDER BY n.depth DESC,n.lft DESC';
        $pages = $this->db->fetchAllAssociative($query, [$ids], [ArrayParameterType::STRING]);

        foreach (['nav:main', 'nav:footer'] as $root) {
            $this->paths->replaceSet($root, $retiring, function () use ($root, $pages, $parents): void {
                foreach ($pages as $page) {
                    if ($root === $page['tree_key']) {
                        $this->writer->remove((string) $page['id']);
                    }
                }

                foreach ($parents as $id) {
                    $current = $this->db->fetchOne('SELECT tree_key FROM tree_node WHERE id = ?', [$id], [Types::STRING]);

                    if ($root === $current) {
                        $this->structure->removePage($root, $id);
                    }
                }
            });
        }

        return $messages;
    }

    /** Keep a predecessor that still serves a target address, its ancestors and its content in durable ownership.
     * @param array<string, string>                $obsolete
     * @param array<string, array<string, string>> $targets  page UUID → locale → path
     * @param list<string>                         $skipped  existing pages still in the manifest but unavailable in enabled languages
     *
     * @return array<string, string> */
    public function deferred(DemoSet $set, array $obsolete, array $targets, array $skipped = []): array
    {
        $obsoletePages = array_fill_keys($this->ids($set, $obsolete, 'p'), true);
        $keep = array_intersect_key($obsoletePages, array_flip($skipped));

        foreach ($targets as $id => $locales) {
            foreach ($locales as $locale => $path) {
                $current = $this->paths->resolve($locale, $path);

                if (null !== $current?->pageId && $current->pageId !== $id && isset($obsoletePages[$current->pageId])
                    && false !== $this->db->fetchOne(
                        'SELECT page_id FROM page_language_state WHERE page_id = ? AND locale = ? '
                            . 'AND state = ? AND published_snapshot_id IS NOT NULL',
                        [$current->pageId, $locale, 'published'],
                        [Types::STRING, Types::STRING, Types::STRING],
                    )) {
                    $keep[$current->pageId] = true;
                }
            }
        }

        foreach (array_keys($keep) as $id) {
            $query = 'SELECT a.id,p.id AS page_id FROM page old JOIN tree_node n ON n.id = old.node_id '
                . 'JOIN tree_node a ON a.tree_key = n.tree_key AND a.lft <= n.lft AND a.rgt >= n.rgt '
                . 'LEFT JOIN page p ON p.node_id = a.id WHERE old.id = ?';

            foreach ($this->db->fetchAllAssociative($query, [$id], [Types::STRING]) as $ancestor) {
                $keep[(string) $ancestor['id']] = true;

                if (null !== $ancestor['page_id']) {
                    $keep[(string) $ancestor['page_id']] = true;
                }
            }
        }
        $query = 'SELECT content_id FROM page_content WHERE page_id IN (?) '
            . 'UNION SELECT content_id FROM page_public_content WHERE page_id IN (?)';
        $ids = array_keys($keep);

        foreach ($this->db->fetchFirstColumn($query, [$ids, $ids], [ArrayParameterType::STRING, ArrayParameterType::STRING]) as $id) {
            $keep[(string) $id] = true;
        }

        return array_filter($obsolete, static fn (string $id): bool => isset($keep[$id]));
    }

    /** @param array<string, string> $records
     * @return list<string> */
    private function ids(DemoSet $set, array $records, string $kind): array
    {
        $prefix = $this->ownership->kind($set, $kind);

        return array_values(array_filter($records, static fn (string $key): bool => str_starts_with($key, $prefix), ARRAY_FILTER_USE_KEY));
    }
}
