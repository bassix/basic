<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\PublishedPage;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ContentContacts;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Group candidates are scoped to one subtree and paged in SQL; no global path projection. */
final readonly class PublishedGroups
{
    public function __construct(private Connection $db, private MediaReferences $media, private Clock $clock, private SiteLanguages $languages, private PublishedTypes $types)
    {
    }

    /** The same bounded subtree probe for menus, alternates, nested groups and address history.
     * n is the group node and r is its address. */
    public static function hasChild(PublishedTypes $types): string
    {
        return '(SELECT child.id FROM tree_node d JOIN page child ON child.node_id = d.id JOIN page_language_state cl ON cl.page_id = child.id AND cl.locale = r.locale AND cl.state = ? JOIN page_snapshot cs ON cs.id = cl.published_snapshot_id AND cs.page_id = child.id AND cs.locale = cl.locale AND cs.kind = cl.state JOIN page_path cp ON cp.page_id = child.id AND cp.locale = cl.locale AND cp.current = ? WHERE d.tree_key = n.tree_key AND d.lft > n.lft AND d.lft < n.rgt AND d.rgt < n.rgt AND child.type <> \'post\'
            AND NOT EXISTS (SELECT 1 FROM tree_node h JOIN navigation_entry hidden ON hidden.id = h.id
                WHERE h.tree_key = d.tree_key AND h.lft > n.lft AND h.lft <= d.lft AND h.rgt >= d.rgt AND hidden.visible = FALSE)
            AND child.trashed = ? AND ' . $types->sql('child') . ' AND (child.type <> \'post\' OR child.published_at <= ?) AND (child.visible_from IS NULL OR child.visible_from <= ?) AND (child.visible_until IS NULL OR child.visible_until > ?) LIMIT 1) IS NOT NULL';
    }

    public function byPath(string $locale, string $path, int $number = 1): ?PublishedPage
    {
        if ($number < 1 || $number > 999999) {
            return null;
        }
        $group = $this->db->fetchAssociative('SELECT e.id,e.labels,e.address,n.lft,n.rgt,n.tree_key,r.current,c.path FROM page_path r JOIN page_path c ON c.entry_id = r.entry_id AND c.locale = r.locale AND c.current = TRUE JOIN navigation_entry e ON e.id = r.entry_id JOIN tree_node n ON n.id = e.id WHERE r.locale = ? AND r.path_key = ? AND r.path = ? AND e.target_type = ?', [$locale, hash('sha256', $path), $path, 'group'], [Types::STRING, Types::STRING, Types::STRING, Types::STRING]);

        if (false === $group) {
            return null;
        }$id = (string) $group['id'];
        $address = json_decode((string) $group['address'], true, 8, JSON_THROW_ON_ERROR);
        $labels = json_decode((string) $group['labels'], true, 4, JSON_THROW_ON_ERROR);

        if (!is_array($address) || !is_array($labels) || !is_string($labels[$locale] ?? null)) {
            return null;
        }
        $all = 'overview' === ($address['mode'] ?? null) && 'all_levels' === ($address['depth'] ?? null);
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        [$sql, $values, $types] = $this->candidates($group, $locale, $all);
        $total = (int) $this->db->fetchOne($sql . 'SELECT COUNT(*) FROM selected', $values, $types);

        if (0 === $total) {
            return null;
        }
        $redirect = 'redirect_first_child' === ($address['mode'] ?? 'redirect_first_child');
        $pages = $redirect ? 1 : max(1, (int) ceil($total / 20));

        if ($number > $pages) {
            return null;
        }

        if (!EditorReads::flag($group['current'])) {
            $target = '/' . $locale . '/' . $group['path'];

            return new PublishedPage(
                $id,
                'page',
                $locale,
                $path,
                '/' . $locale . '/' . $path,
                '',
                '',
                ['title' => '', 'description' => '', 'noindex' => true, 'nofollow' => true, 'canonicalPath' => $target, 'alternates' => []],
                [],
                [],
                redirectTo: $target
            );
        }
        $rows = $this->db->fetchAllAssociative($sql . $this->rows($redirect ? 1 : 20, $redirect ? 0 : ($number - 1) * 20) . ' ORDER BY lft', [...$values, $locale], [...$types, Types::STRING]);
        $cards = $this->cards($rows, $locale);
        $alternates = [];

        foreach ($this->db->fetchAllAssociative('SELECT r.locale,r.path FROM page_path r JOIN tree_node n ON n.id = r.entry_id WHERE r.entry_id = ? AND r.current = ? AND ' . self::hasChild($this->types) . ' ORDER BY r.locale', [$id, true, 'published', true, false, $now, $now, $now], [Types::STRING, Types::BOOLEAN, Types::STRING, Types::BOOLEAN, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]) as $row) {
            if (!$this->languages->allows((string) $row['locale'])) {
                continue;
            }
            $alternates[] = ['locale' => (string) $row['locale'], 'path' => '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path'])];
        }
        $crumbs = $this->breadcrumbs($id, $locale);
        $href = '/' . $locale . ('' === $path ? '' : '/' . $path);
        $title = ContentContacts::omit($labels[$locale]);

        return new PublishedPage($id, 'group', $locale, $path, $href, $title, '', ['title' => $title, 'description' => '', 'noindex' => false, 'nofollow' => false, 'canonicalPath' => $href, 'alternates' => $alternates], $crumbs, [], children: $redirect ? [] : $cards, mode: (string) ($address['mode'] ?? 'redirect_first_child'), depth: (string) ($address['depth'] ?? 'first_level'), redirectTo: $redirect ? $cards[0]['path'] : null, total: $redirect ? 1 : $total, page: $number, pages: $pages);
    }

    /** @return list<array{name:string,path:string}> */
    public function breadcrumbs(string $entryId, string $locale): array
    {
        return $this->pageContext($entryId, $locale)['breadcrumbs'];
    }

    /** Ancestors and the first public child level share one round trip. Images join the page head's batch.
     * @param array{tree_key:string,lft:int,rgt:int}|null $node
     *
     * @return array{breadcrumbs:list<array{name:string,path:string}>,children:list<array<string,mixed>>} */
    public function pageContext(string $entryId, string $locale, ?array $node = null): array
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $sql = 'SELECT \'breadcrumb\' AS context_kind,n.id,n.lft AS context_lft,n.rgt,e.labels,p.id AS page_id,s.fields,s.teaser_media_id,r.path FROM tree_node n JOIN tree_node leaf ON leaf.tree_key = n.tree_key AND n.lft <= leaf.lft AND n.rgt >= leaf.rgt JOIN navigation_entry e ON e.id = n.id LEFT JOIN page p ON p.node_id = n.id LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = ? AND l.state = ? LEFT JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state JOIN page_path r ON r.locale = ? AND r.current = ? AND (r.page_id = p.id OR r.entry_id = n.id) WHERE leaf.id = ? AND (p.id IS NULL OR (p.trashed = ? AND ' . $this->types->sql() . ' AND s.id IS NOT NULL AND (p.type <> \'post\' OR p.published_at <= ?) AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?)))';
        $values = [$locale, 'published', $locale, true, $entryId, false, $now, $now, $now];
        $types = [Types::STRING, Types::STRING, Types::STRING, Types::BOOLEAN, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE];

        if (null !== $node && $node['rgt'] > $node['lft'] + 1) {
            [$candidates, $childValues, $childTypes] = $this->candidates($node, $locale, false);
            $sql = $candidates . $sql . " UNION ALL SELECT 'child' AS context_kind,child.* FROM (" . $this->rows(12) . ') child';
            $values = [...$childValues, ...$values, $locale];
            $types = [...$childTypes, ...$types, Types::STRING];
        }
        $crumbs = $children = [];

        foreach ($this->db->fetchAllAssociative($sql . ' ORDER BY context_kind,context_lft', $values, $types) as $row) {
            if ('child' === $row['context_kind']) {
                $children[] = $row;

                continue;
            }
            $fields = is_string($row['fields']) ? json_decode($row['fields'], true, 16, JSON_THROW_ON_ERROR) : [];
            $crumbs[] = ['name' => $this->entryName((string) $row['labels'], $locale, $fields), 'path' => '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path'])];
        }

        return ['breadcrumbs' => $crumbs, 'children' => $children];
    }

    /** @param list<array<string,mixed>> $rows
     * @param array<string,array<string,mixed>>|null $media
     *
     * @return list<array<string,mixed>> */
    public function cards(array $rows, string $locale, ?array $media = null): array
    {
        $cards = $images = [];

        foreach ($rows as $row) {
            $owner = (string) ($row['page_id'] ?? $row['id']);
            $fields = is_string($row['fields']) ? json_decode($row['fields'], true, 16, JSON_THROW_ON_ERROR) : [];
            $cards[] = ['id' => $owner, 'kind' => null === $row['page_id'] ? 'group' : 'page', 'title' => $this->entryName((string) $row['labels'], $locale, $fields), 'teaser' => ContentContacts::omit((string) ($fields['excerpt'] ?? '')), 'path' => '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']), 'teaserMedia' => null];
            $images[$owner] = is_string($fields['teaserMediaId'] ?? null) ? $fields['teaserMediaId'] : null;
        }
        $media ??= $this->media->publicImages(array_values(array_filter(array_values($images), static fn (?string $id): bool => null !== $id)), $locale);

        foreach ($cards as &$card) {
            $card['teaserMedia'] = $media[$images[$card['id']] ?? ''] ?? null;
        }unset($card);

        return $cards;
    }

    /** The visible entries of one subtree, or its first level. A hidden entry hides everything below it, matching the v3 walk.
     * Read in the order of the tree, the highest right bound so far tells whether an earlier entry contains this one. That is
     * one pass; a join compares every entry with every hidden one, and MariaDB took those of the whole site for it (#2687).
     * The passes carry keys only: MariaDB is slow with texts in them. {@see self::rows()} reads the texts of the shown rows.
     *
     * @param array<string,mixed> $group
     *
     * @return array{string,list<mixed>,list<string>} */
    private function candidates(array $group, string $locale, bool $all): array
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $scope = [$group['tree_key'], (int) $group['lft'], (int) $group['rgt']];
        $scopeTypes = [Types::STRING, Types::INTEGER, Types::INTEGER];
        $pageSql = 'SELECT n.id,n.lft,n.rgt,p.id AS page_id,s.id AS snapshot_id,r.path_key,0 AS hidden_to FROM tree_node n JOIN navigation_entry e ON e.id = n.id AND e.visible = TRUE JOIN page p ON p.node_id = n.id JOIN page_language_state l ON l.page_id = p.id AND l.locale = ? AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state JOIN page_path r ON r.page_id = p.id AND r.locale = l.locale AND r.current = ? WHERE n.tree_key = ? AND n.lft > ? AND n.rgt < ? AND p.trashed = ? AND ' . $this->types->sql() . " AND p.type <> 'post' AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?)";
        // Both lft bounds keep leaf probes empty and avoid scanning every later node.
        // A bounded scalar lookup avoids flattening this subtree predicate into a large semijoin on MariaDB.
        $groupSql = 'SELECT n.id,n.lft,n.rgt,NULL,NULL,r.path_key,0 FROM tree_node n JOIN navigation_entry e ON e.id = n.id AND e.visible = TRUE JOIN page_path r ON r.entry_id = n.id AND r.locale = ? AND r.current = ? WHERE n.tree_key = ? AND n.lft > ? AND n.rgt < ? AND e.target_type = ? AND ' . self::hasChild($this->types);
        // A hidden entry without children covers nothing. Posts are such entries, a thousand of them below one listing.
        $hiddenSql = 'SELECT n.id,n.lft,n.rgt,NULL,NULL,NULL,n.rgt FROM tree_node n JOIN navigation_entry e ON e.id = n.id WHERE n.tree_key = ? AND n.lft > ? AND n.lft < ? AND n.rgt > n.lft + 1 AND e.visible = FALSE';
        $sql = "WITH candidates AS ($pageSql UNION ALL $groupSql UNION ALL $hiddenSql), covered AS (SELECT c.*,MAX(c.hidden_to) OVER (ORDER BY c.lft) AS covered_to FROM candidates c), ";
        $visible = 'FROM covered WHERE hidden_to = 0 AND covered_to < rgt';
        $sql .= $all
            ? "selected AS (SELECT * $visible) "
            : "nested AS (SELECT id,lft,rgt,page_id,snapshot_id,path_key,MAX(rgt) OVER (ORDER BY lft ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS inside_to $visible), selected AS (SELECT * FROM nested WHERE inside_to IS NULL OR inside_to < rgt) ";

        return [
            $sql,
            [$locale, 'published', true, ...$scope, false, $now, $now, $locale, true, ...$scope, 'group', 'published', true, false, $now, $now, $now, ...$scope],
            [Types::STRING, Types::STRING, Types::BOOLEAN, ...$scopeTypes, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::STRING, Types::BOOLEAN, ...$scopeTypes, Types::STRING, Types::STRING, Types::BOOLEAN, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, ...$scopeTypes],
        ];
    }

    /** The texts of one page of the selection; the only parameter is the language. */
    private function rows(int $limit, int $offset = 0): string
    {
        return "SELECT c.id,c.lft,c.rgt,e.labels,c.page_id,s.fields,s.teaser_media_id,r.path FROM (SELECT * FROM selected ORDER BY lft LIMIT $limit OFFSET $offset) c JOIN navigation_entry e ON e.id = c.id JOIN page_path r ON r.locale = ? AND r.path_key = c.path_key LEFT JOIN page_snapshot s ON s.id = c.snapshot_id";
    }

    /** @param array<string,mixed> $fields */
    private function entryName(string $labels, string $locale, array $fields): string
    {
        $names = json_decode($labels, true, 4, JSON_THROW_ON_ERROR);

        return ContentContacts::omit((string) ($names[$locale] ?? $fields['title'] ?? ''));
    }
}
