<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\HomeTarget;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Application\PageStructure;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ContentContacts;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class DbalPageStructure implements PageStructure
{
    public function __construct(private Connection $db, private ContentModel $model, private PagePaths $storedPaths, private Clock $clock, private SiteLanguages $languages, private PublishedTypes $types, private AuthorizationCheckerInterface $authorization, private PublishedHomeAddresses $homes)
    {
    }
    public function enabled(): bool
    {
        return 'v4' === $this->model->value;
    }
    public function attached(string $entryId): bool
    {
        return $this->enabled() && false !== $this->db->fetchOne('SELECT id FROM page WHERE node_id = ?', [$entryId]);
    }
    public function validateMove(string $entryId, ?string $parent): void
    {
        if (!$this->enabled()) {
            return;
        }
        $page = $this->db->fetchAssociative('SELECT p.type,n.parent_id FROM page p JOIN tree_node n ON n.id = p.node_id WHERE n.id = ?', [$entryId]);

        if (false !== $page && 'post' === $page['type'] && $parent !== $page['parent_id'] && (null === $parent || 'listing' !== $this->db->fetchOne('SELECT type FROM page WHERE node_id = ? AND trashed = FALSE', [$parent]))) {
            EditorInput::fail('parentId', 'listing_required');
        }
    }
    public function menuTargets(string $root): array
    {
        $targets = [];
        $sql = "SELECT p.id, p.trashed, p.type, p.node_id FROM tree_node n JOIN navigation_entry e ON e.id = n.id JOIN page p ON p.id = e.target_value WHERE n.tree_key = ? AND e.target_type = 'managed'";

        foreach ($this->db->fetchAllAssociative($sql, [$root]) as $row) {
            $targets[(string) $row['id']] = [
                'trashed'      => EditorReads::flag($row['trashed']),
                'listingOwner' => 'listing' === $row['type'] ? (string) $row['node_id'] : null,
            ];
        }

        return $targets;
    }
    public function canLink(string $pageId, bool $unchanged = false): bool
    {
        return $this->authorization->isGranted('page.read') && false !== $this->db->fetchOne('SELECT p.id FROM page p WHERE p.id = ? AND ' . ($unchanged ? '' : 'p.trashed = FALSE AND ') . $this->types->sql(), [$pageId], [Types::STRING]);
    }

    /** Move guards need the whole root including trash. The chooser spans all roots. */
    public function pages(string $root, bool $forStructure = false): array
    {
        if ($forStructure && !$this->authorization->isGranted('page.read')) {
            return [];
        }
        $scope = $forStructure
            ? '(p.trashed = FALSE OR p.id IN (SELECT e.target_value FROM navigation_entry e JOIN tree_node ref ON ref.id = e.id WHERE ref.tree_key = ? AND e.target_type = \'managed\')) AND ' . $this->types->sql()
            : 'n.tree_key = ?';
        $result = [];

        foreach ($this->db->fetchAllAssociative('SELECT p.id, p.node_id, p.type, p.version, p.trashed, t.locale, t.title, t.slug, t.slug_automatic, r.path, l.state, s.id AS published_snapshot_id, p.visible_from, p.visible_until FROM page p JOIN tree_node n ON n.id = p.node_id JOIN page_translation t ON t.page_id = p.id LEFT JOIN page_path r ON r.page_id = p.id AND r.locale = t.locale AND r.current = ? LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = t.locale LEFT JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE ' . $scope . ' ORDER BY p.updated_at DESC, p.id, t.locale', [true, $root], [Types::BOOLEAN, Types::STRING]) as $row) {
            $id = (string) $row['id'];
            $locale = (string) $row['locale'];
            $result[$id] ??= ['id' => $id, 'ownerId' => (string) $row['node_id'], 'kind' => 'page', 'type' => $row['type'], 'version' => (int) $row['version'], 'labels' => [], 'slugs' => [], 'paths' => [], 'published' => false, 'contentId' => null, 'trashed' => EditorReads::flag($row['trashed']), 'contentTrashed' => null, 'members' => []];
            $now = $this->clock->now();
            $result[$id]['published'] = $result[$id]['published'] || ('published' === $row['state'] && null !== $row['published_snapshot_id'] && !EditorReads::flag($row['trashed']) && $this->languages->allows($locale) && (null === $row['visible_from'] || new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')) <= $now) && (null === $row['visible_until'] || new \DateTimeImmutable((string) $row['visible_until'], new \DateTimeZone('UTC')) > $now));
            $result[$id]['labels'][$locale] = (string) $row['title'];
            $result[$id]['slugs'][$locale] = ['slug' => (string) $row['slug'], 'automatic' => EditorReads::flag($row['slug_automatic'])];
            $result[$id]['paths'][$locale] = '/' . $locale . ('' === ($row['path'] ?? '') ? '' : '/' . $row['path']);
        }

        return array_values($result);
    }
    public function navigation(string $root): array
    {
        $rows = $this->db->fetchAllAssociative('SELECT k.revision,n.id,n.parent_id,n.sort_order,n.lft,n.rgt,n.depth,e.labels,e.target_type,e.target_value,e.visible,e.new_tab,e.address FROM tree_key k LEFT JOIN (tree_node n JOIN navigation_entry e ON e.id = n.id AND e.visible = TRUE AND n.tree_key = ?) ON n.tree_key = k.tree_key WHERE k.tree_key = ? ORDER BY n.lft', [$root, $root]);
        $revision = [] === $rows ? null : (int) $rows[0]['revision'];
        $forest = array_values(array_filter($rows, static fn (array $row): bool => null !== $row['id']));
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $paths = $titles = [];
        $groupIds = array_column(array_filter($forest, static fn (array $row): bool => 'group' === $row['target_type']), 'id');

        // Explicit labels win over snapshot titles. A target can occur more than once in this root.
        $languages = array_fill_keys($this->languages->enabled(), true);
        $fallback = [];

        foreach ($forest as $entry) {
            if ('managed' === $entry['target_type'] && [] !== array_diff_key($languages, json_decode((string) $entry['labels'], true, 4, JSON_THROW_ON_ERROR))) {
                $fallback[(string) $entry['target_value']] = true;
            }
        }

        // A missing snapshot must still yield SQL NULL. Bound the optional filter for sparsely labelled menus.
        $filter = [] !== $fallback && count($fallback) <= 64;
        $projection = match (true) {
            [] === $fallback => '1',
            $filter          => "CASE WHEN s.page_id IN (?) THEN s.fields ELSE '{}' END",
            default          => 's.fields',
        };
        $parameters = $filter ? [array_keys($fallback)] : [];
        $bindings = $filter ? [ArrayParameterType::STRING] : [];

        // Use the root's visible entry set without expanding it into thousands of query parameters.
        // Validate snapshots by primary key after restricting the root, avoiding a global snapshot/path join.
        $pageSql = 'SELECT p.id,r.locale,r.path,0 AS home_claim,p.type,(SELECT ' . $projection . ' FROM page_snapshot s WHERE s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state) AS fields FROM page p JOIN page_path r ON r.page_id = p.id AND r.current = ? JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? WHERE p.id IN (SELECT e.target_value FROM tree_node n JOIN navigation_entry e ON e.id = n.id WHERE n.tree_key = ? AND e.visible = TRUE AND e.target_type = \'managed\') AND p.trashed = ? AND ' . $this->types->sql() . ' AND (p.type <> \'post\' OR p.published_at <= ?) AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?)';
        // Keep the correlated subtree probe bounded instead of flattening it into a large semijoin.
        $groupSql = 'SELECT n.id,r.locale,r.path,0 AS home_claim,NULL,NULL FROM tree_node n JOIN page_path r ON r.entry_id = n.id AND r.current = ? WHERE n.id IN (?) AND ' . PublishedGroups::hasChild($this->types);

        $builtinHome = array_any($forest, static fn (array $row): bool => HomeTarget::builtin((string) $row['target_type'], (string) $row['target_value']));
        $home = $this->homes->pageQuery();
        $homeSql = $builtinHome ? ' UNION ALL SELECT id,locale,path,1 AS home_claim,NULL,NULL FROM (' . $home['sql'] . ') home' : '';
        $homeLocales = [];

        foreach ($this->db->fetchAllAssociative($pageSql . ' UNION ALL ' . $groupSql . $homeSql, [...$parameters, true, 'published', $root, false, $now, $now, $now, true, $groupIds, 'published', true, false, $now, $now, $now, ...($builtinHome ? $home['values'] : [])], [...$bindings, Types::BOOLEAN, Types::STRING, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::BOOLEAN, ArrayParameterType::STRING, Types::STRING, Types::BOOLEAN, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, ...($builtinHome ? $home['types'] : [])]) as $row) {
            $locale = (string) $row['locale'];

            if (!$this->languages->allows($locale) || (null !== $row['type'] && null === $row['fields'])) {
                continue;
            }

            if (1 === (int) $row['home_claim']) {
                $homeLocales[$locale] = true;
            } else {
                $id = (string) $row['id'];

                if (null !== $row['type'] && isset($fallback[$id])) {
                    $fields = json_decode((string) $row['fields'], true, 16, JSON_THROW_ON_ERROR);
                    $titles[$id][$locale] = mb_substr(ContentContacts::omit((string) $fields['title']), 0, 120);
                }
                $paths[$id][$locale] = '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']);
            }
        }

        return ['revision' => $revision, 'rows' => $forest, 'titles' => $titles, 'paths' => $paths, 'homeLocales' => $homeLocales];
    }
    public function paths(bool $published): array
    {
        if (!$this->enabled()) {
            return [];
        }
        $rows = $this->db->fetchAllAssociative('SELECT r.page_id, r.entry_id, r.locale, r.path, p.trashed, p.visible_from, p.visible_until, l.state, s.id AS snapshot_id FROM page_path r LEFT JOIN page p ON p.id = r.page_id LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale LEFT JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE r.current = ?', [true], [ParameterType::BOOLEAN]);
        $result = [];
        $now = $this->clock->now();

        foreach ($rows as $row) {
            if (null === $row['page_id']) {
                continue;
            }

            if ($published && (!$this->languages->allows((string) $row['locale']) || null === $row['snapshot_id'] || 'published' !== $row['state'] || EditorReads::flag($row['trashed']) || (null !== $row['visible_from'] && new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')) > $now) || (null !== $row['visible_until'] && new \DateTimeImmutable((string) $row['visible_until'], new \DateTimeZone('UTC')) <= $now))) {
                continue;
            }
            $result[(string) $row['page_id']][(string) $row['locale']] = '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path']);
        }

        foreach ($rows as $row) {
            if (null === $row['entry_id'] || ($published && !$this->languages->allows((string) $row['locale']))) {
                continue;
            }
            $locale = (string) $row['locale'];
            $path = '/' . $locale . '/' . $row['path'];
            $nonempty = !$published;

            foreach ($result as $paths) {
                if (str_starts_with($paths[$locale] ?? '', $path . '/')) {
                    $nonempty = true;

                    break;
                }
            }

            if ($nonempty) {
                $result[(string) $row['entry_id']][$locale] = $path;
            }
        }

        return $result;
    }
    public function confirmPaths(array $before, bool $confirmed): void
    {
        if ($confirmed || !$this->enabled()) {
            return;
        }
        $after = $this->paths(true);
        $changes = [];

        foreach ($before as $id => $paths) {
            foreach ($paths as $locale => $path) {
                if (($after[$id][$locale] ?? null) !== $path) {
                    $changes[] = ['locale' => $locale, 'from' => $path, 'to' => $after[$id][$locale] ?? null];
                }
            }
        }

        if ([] !== $changes) {
            throw new \App\Core\Shared\Application\Rejected(\App\Core\Shared\Application\Rejection::PathsChange, members: ['paths' => $changes]);
        }
    }
    public function changed(string $root, array $before = [], bool $confirmed = false): void
    {
        if ($this->enabled()) {
            $protected = $this->db->fetchFirstColumn('SELECT DISTINCT p.id FROM page p JOIN tree_node n ON n.id = p.node_id JOIN page_language_state l ON l.page_id = p.id WHERE n.tree_key = ? AND p.type = ? AND l.state IN (?, ?)', [$root, 'post', 'published', 'scheduled'], [Types::STRING, Types::STRING, Types::STRING, Types::STRING]);
            $storedBefore = $this->paths(false);
            $this->storedPaths->rebuildRoot($root);

            if (!$this->authorization->isGranted('page.publish')) {
                $storedAfter = $this->paths(false);

                foreach ($protected as $page) {
                    foreach ($storedBefore[$page] ?? [] as $locale => $path) {
                        if (($storedAfter[$page][$locale] ?? null) !== $path) {
                            throw new AccessDeniedException();
                        }
                    }
                }
            }

            if (!$this->authorization->isGranted('page.publish')) {
                $after = $this->paths(true);

                foreach ($before as $page => $locales) {
                    if (($after[$page] ?? null) !== $locales) {
                        throw new AccessDeniedException();
                    }
                }
            }
            $this->confirmPaths($before, $confirmed);
        }
    }
}
