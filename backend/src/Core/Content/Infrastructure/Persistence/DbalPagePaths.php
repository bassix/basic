<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PathMatch;
use App\Core\Content\Domain\PagePath;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;

/** Read the forest once, compute addresses in memory, then replace the affected claims in bounded batches. */
final class DbalPagePaths implements PagePaths
{
    private ?string $deferredRoot = null;

    /** @var array<string, true> */
    private array $retiring = [];

    public function __construct(
        private readonly Connection $db,
        private readonly ContentModel $model,
        private readonly StructureEntries $structure,
        private readonly PageWriteScope $scope,
        private readonly Clock $clock,
        private readonly PublishedTypes $types,
        private readonly SiteLanguages $languages = new SiteLanguages(),
    ) {
    }

    public function resolve(string $locale, string $path): ?PathMatch
    {
        $row = $this->db->fetchAssociative('SELECT page_id, entry_id, current FROM page_path WHERE locale = ? AND path_key = ? AND path = ?', [$locale, hash('sha256', $path), $path]);

        return false === $row ? null : new PathMatch(null === $row['page_id'] ? null : (string) $row['page_id'], $locale, $path, \in_array($row['current'], [true, 1, '1', 't', 'true'], true), null === $row['entry_id'] ? null : (string) $row['entry_id']);
    }

    public function rebuild(string $pageId): void
    {
        $this->model->requireV4();
        $root = $this->db->fetchAssociative('SELECT n.id, n.tree_key, n.lft, n.rgt FROM tree_node n LEFT JOIN page p ON p.node_id = n.id WHERE n.id = ? OR p.id = ?', [$pageId, $pageId]);

        if (false === $root) {
            return;
        }

        if ($this->deferredRoot === $root['tree_key']) {
            return;
        }
        $work = function () use ($root): void {
            $current = $this->db->fetchAssociative('SELECT id, tree_key, lft, rgt FROM tree_node WHERE id = ?', [$root['id']]);

            if (false === $current || $current['tree_key'] !== $root['tree_key']) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $this->replace($current);
        };

        try {
            $this->scope->run((string) $root['tree_key'], $work);
        } catch (UniqueConstraintViolationException $error) {
            throw new Rejected(Rejection::RouteCollision, previous: $error);
        }
    }

    public function rebuildRoot(string $root): void
    {
        if ($this->deferredRoot === $root) {
            return;
        }
        $work = fn () => $this->replace(['tree_key' => $root, 'lft' => 0, 'rgt' => PHP_INT_MAX]);

        try {
            $this->scope->run($root, $work);
        } catch (UniqueConstraintViolationException $error) {
            throw new Rejected(Rejection::RouteCollision, previous: $error);
        }
    }

    public function replaceSet(string $root, array $retiring, callable $work): mixed
    {
        if ($this->deferredRoot === $root) {
            return $work();
        }

        return $this->scope->run($root, function () use ($root, $retiring, $work): mixed {
            $this->deferredRoot = $root;
            $this->retiring = array_fill_keys($retiring, true);

            try {
                $result = $work();
                $this->replace(['tree_key' => $root, 'lft' => 0, 'rgt' => PHP_INT_MAX]);

                return $result;
            } finally {
                $this->deferredRoot = null;
                $this->retiring = [];
            }
        });
    }

    /** @param array<string, mixed> $root */
    private function replace(array $root): void
    {
        $nodes = $this->db->fetchAllAssociative('SELECT n.id, n.parent_id, n.lft, n.rgt, e.target_type, e.address, p.id AS page_id, p.trashed FROM tree_node n JOIN navigation_entry e ON e.id = n.id LEFT JOIN page p ON p.node_id = n.id WHERE n.tree_key = ? ORDER BY n.lft', [$root['tree_key']]);
        $translations = $titles = [];

        // A set can store a new disabled translation without claiming an address.
        // Existing disabled claims still participate in the set's collision checks.
        $query = 'SELECT p.id AS page_id, p.node_id, t.locale, t.slug, t.title FROM page_translation t'
            . ' JOIN page p ON p.id = t.page_id JOIN tree_node n ON n.id = p.node_id WHERE n.tree_key = ?'
            . ' AND (t.locale IN (?) OR EXISTS (SELECT 1 FROM page_path r WHERE r.page_id = p.id AND r.locale = t.locale AND r.current = ?))';

        foreach ($this->db->fetchAllAssociative($query, [$root['tree_key'], $this->languages->enabled(), true], [Types::STRING, ArrayParameterType::STRING, Types::BOOLEAN]) as $row) {
            $translations[(string) $row['node_id']][(string) $row['locale']] = (string) $row['slug'];
            $titles[(string) $row['page_id']][(string) $row['locale']] = (string) $row['title'];
        }
        // Ordinary rebuilds have no authority over disabled current claims, including those in Trash.
        $locales = null === $this->deferredRoot ? $this->languages->enabled() : ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];
        $paths = $owners = $rows = $retiredRows = [];

        foreach ($nodes as $node) {
            $id = (string) $node['id'];
            $group = 'group' === $node['target_type'];
            $address = \is_string($node['address']) ? json_decode($node['address'], true, 8, \JSON_THROW_ON_ERROR) : null;
            $addressed = $group && \is_array($address) && true === ($address['enabled'] ?? false);
            $affected = ((int) $node['lft'] >= (int) $root['lft'] && (int) $node['rgt'] <= (int) $root['rgt']) || ($addressed && (int) $node['lft'] <= (int) $root['lft'] && (int) $node['rgt'] >= (int) $root['rgt']);

            if ($affected && (null !== $node['page_id'] || $group)) {
                $owners[] = null !== $node['page_id'] ? (string) $node['page_id'] : $id;
            }

            foreach ($locales as $locale) {
                $parent = null === $node['parent_id'] ? '' : ($paths[(string) $node['parent_id']][$locale] ?? null);
                $slug = null !== $node['page_id'] ? ($translations[$id][$locale] ?? null) : ($addressed ? ($address['slugs'][$locale]['slug'] ?? null) : '');

                if (!\is_string($parent) || !\is_string($slug)) {
                    if ($affected && null !== $node['page_id'] && isset($translations[$id][$locale])) {
                        throw new Rejected(Rejection::Validation, violations: [['field' => 'translations.' . $locale . '.slug', 'code' => 'parent_language']]);
                    }

                    continue;
                }
                $path = PagePath::compose($parent, $slug, null !== $node['page_id']);
                $paths[$id][$locale] = $path;

                if (!$affected || (null !== $node['page_id'] && EditorReads::flag($node['trashed'])) || (null === $node['page_id'] && !$addressed)) {
                    continue;
                }
                $route = new PagePath($locale, $path, pageId: null === $node['page_id'] ? null : (string) $node['page_id'], entryId: $addressed ? $id : null);

                if ($this->structure->pathReserved($path, $locale) || ('' === $slug && '' !== $path)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'translations.' . $locale . '.slug', 'code' => 'reserved']]);
                }
                $record = [$route->pageId, $route->entryId, $locale, $path, hash('sha256', $path), true];
                $owner = $route->pageId ?? $route->entryId;

                if (\is_string($owner) && isset($this->retiring[$owner])) {
                    $retiredRows[] = $record;
                } else {
                    $rows[] = $record;
                }
            }
        }
        $published = [];

        if ([] !== $this->retiring) {
            // A claim transfers only when the successor meets the public reader's language, snapshot and timing gates.
            $query = 'SELECT l.page_id,l.locale FROM page_language_state l JOIN page p ON p.id = l.page_id '
                . 'JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = l.page_id AND s.locale = l.locale '
                . 'AND s.kind = l.state WHERE l.state = ? AND p.trashed = FALSE AND ' . $this->types->sql()
                . ' AND (p.type <> ? OR p.published_at <= ?) AND (p.visible_from IS NULL OR p.visible_from <= ?) '
                . 'AND (p.visible_until IS NULL OR p.visible_until > ?)';
            $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
            $publishedRows = $this->db->fetchAllAssociative($query, ['published', 'post', $now, $now, $now], [
                Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE,
            ]);

            foreach ($publishedRows as $row) {
                $published[(string) $row['page_id']][(string) $row['locale']] = true;
            }
        }
        $targetPaths = [];

        foreach ($rows as $index => $row) {
            $targetPaths[$row[2] . ':' . $row[4]] = $index;
        }

        $this->db->executeStatement('DELETE FROM page_path WHERE entry_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM navigation_entry e WHERE e.id = page_path.entry_id)');
        $claims = $former = $existing = [];
        $owned = array_fill_keys($owners, true);

        foreach ($this->db->fetchAllAssociative('SELECT r.page_id, r.entry_id, r.locale, r.path, r.path_key, r.current, p.trashed, l.state, t.title FROM page_path r LEFT JOIN page p ON p.id = r.page_id LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale LEFT JOIN page_translation t ON t.page_id = r.page_id AND t.locale = r.locale') as $row) {
            if (!\in_array($row['locale'], $locales, true)) {
                continue;
            }
            $existing[$row['locale'] . ':' . $row['path_key']] = $row;

            if (null !== $row['page_id'] && isset($owned[$row['page_id']]) && EditorReads::flag($row['current']) && 'published' === $row['state']) {
                $former[] = [$row['page_id'], null, $row['locale'], $row['path'], $row['path_key'], false];
            }

            if (null !== $row['entry_id'] && isset($owned[$row['entry_id']]) && EditorReads::flag($row['current'])
                && !isset($targetPaths[$row['locale'] . ':' . $row['path_key']])) {
                $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
                $public = $this->db->fetchOne(
                    'SELECT 1 FROM page_path r JOIN tree_node n ON n.id = r.entry_id WHERE r.entry_id = ? AND r.locale = ? AND r.current = TRUE AND ' . PublishedGroups::hasChild($this->types),
                    [$row['entry_id'], $row['locale'], 'published', true, false, $now, $now, $now],
                    [Types::STRING, Types::STRING, Types::STRING, Types::BOOLEAN, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE],
                );

                if (false !== $public) {
                    $former[] = [null, $row['entry_id'], $row['locale'], $row['path'], $row['path_key'], false];
                }
            }

            if (EditorReads::flag($row['current']) && !EditorReads::flag($row['trashed']) && !isset($owned[$row['page_id'] ?? $row['entry_id']])) {
                $claims[$row['locale'] . ':' . $row['path_key']] = $row;
            }
        }

        foreach ($retiredRows as $row) {
            $key = $row[2] . ':' . $row[4];
            $index = $targetPaths[$key] ?? null;

            if (isset($claims[$key])) {
                continue;
            }

            if (null === $index) {
                $rows[] = $row;
            } elseif (null !== $rows[$index][0] && !isset($published[$rows[$index][0]][$row[2]])) {
                // A new draft never takes a live address away from its obsolete predecessor.
                $rows[$index] = $row;
            }
        }

        foreach ($rows as $index => $row) {
            $key = $row[2] . ':' . $row[4];
            $claim = $claims[$key] ?? null;
            $owner = $claim['page_id'] ?? $claim['entry_id'] ?? null;

            if (!\is_string($owner) || !isset($this->retiring[$owner])) {
                continue;
            }

            if (null !== $row[0] && !isset($published[$row[0]][$row[2]])) {
                unset($rows[$index]);
            } else {
                // The global route lease permits claim transfer without mutating the predecessor's tree.
                unset($claims[$key]);
            }
        }

        foreach ($rows as $row) {
            $key = $row[2] . ':' . $row[4];

            if (isset($claims[$key])) {
                $claim = $claims[$key];

                throw new Rejected(Rejection::RouteCollision, members: ['locale' => $row[2], 'path' => '/' . $row[2] . ('' === $row[3] ? '' : '/' . $row[3]), 'pageId' => $claim['page_id'], 'pageTitle' => (string) ($claim['title'] ?? '')]);
            }
            $claims[$key] = ['page_id' => $row[0], 'title' => null === $row[0] ? '' : ($titles[$row[0]][$row[2]] ?? '')];
        }

        foreach (array_chunk($owners, 400) as $chunk) {
            $this->db->executeStatement('DELETE FROM page_path WHERE (page_id IN (?) OR entry_id IN (?)) AND current = TRUE AND locale IN (?)', [$chunk, $chunk, $locales], [ArrayParameterType::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING]);
        }

        $currentKeys = $superseded = [];

        foreach ($rows as $row) {
            $key = $row[2] . ':' . $row[4];
            $currentKeys[$key] = true;
            $old = $existing[$key] ?? null;

            if (null !== $old && (!EditorReads::flag($old['current']) || !isset($owned[$old['page_id'] ?? $old['entry_id']]))) {
                $superseded[] = [$row[2], $row[4]];
            }
        }

        // Claims already owned by this subtree were removed above; replace only superseded aliases/trash.
        foreach (array_chunk($superseded, 500) as $chunk) {
            $values = array_merge(...$chunk);
            $this->db->executeStatement('DELETE FROM page_path WHERE (locale, path_key) IN (' . implode(', ', array_fill(0, count($chunk), '(?, ?)')) . ')', $values, array_fill(0, count($values), Types::STRING));
        }

        foreach ($former as $row) {
            $key = $row[2] . ':' . $row[4];

            if (!isset($currentKeys[$key]) && !isset($claims[$key])) {
                $rows[] = $row;
                $currentKeys[$key] = true;
            }
        }

        foreach (array_chunk($rows, 500) as $chunk) {
            $values = $types = [];

            foreach ($chunk as $row) {
                foreach ($row as $index => $value) {
                    $values[] = $value;
                    $types[] = 5 === $index ? ParameterType::BOOLEAN : Types::STRING;
                }
            }
            $this->db->executeStatement('INSERT INTO page_path (page_id, entry_id, locale, path, path_key, current) VALUES ' . implode(', ', array_fill(0, \count($chunk), '(?, ?, ?, ?, ?, ?)')), $values, $types);
        }
    }
}
