<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\EditorTaxonomy;
use App\Core\Content\Application\PostReads;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ContentContacts;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** All collection channels share this snapshot/state/visibility selection; cards never load bodies. */
final readonly class PublishedPosts implements PostReads, CommentPosts
{
    public function __construct(
        private Connection $db,
        private Clock $clock,
        private SiteLanguages $languages,
        private ModuleGate $modules,
        private PublishedTypes $types,
        private MediaReferences $media,
        private EditorTaxonomy $taxonomy,
        private ContentModel $model,
    ) {
    }

    public function find(string $post, string $locale): ?CommentPost
    {
        $available = 'v4' === $this->model->value && $this->languages->allows($locale);

        if (!$available) {
            return null;
        }
        // The selection's inline PublishedTypes predicate includes the blog gate in this one read.
        [$selection, $values, $types] = $this->selection([$locale], checkModule: false);
        $audience = $this->types->module(ModuleRegistry::CUSTOMERS);
        $preference = "(SELECT setting_value FROM module_settings WHERE module = '" . ModuleRegistry::COMMENTS . "' AND setting_key = 'customersOnly')";
        $sql = 'SELECT p.id,p.comments_open,r.path,s.fields,' . $audience . ' AS customers_active,' . $preference . ' AS customers_only';
        $sql .= $selection . ' AND p.id = ?';
        $values[] = $post;
        $types[] = Types::STRING;
        $row = $this->db->fetchAssociative($sql, $values, $types);

        if (false === $row) {
            return null;
        }
        $fields = json_decode((string) $row['fields'], true, 16, \JSON_THROW_ON_ERROR);
        $title = \is_array($fields) && \is_string($fields['title'] ?? null) ? $fields['title'] : '';

        return new CommentPost(
            (string) $row['id'],
            $locale,
            ContentContacts::omit($title),
            '/' . $locale . '/' . $row['path'],
            EditorReads::flag($row['comments_open']),
            EditorReads::flag($row['customers_active']) && true === $this->db->convertToPHPValue($row['customers_only'], Types::JSON),
        );
    }

    /** @param list<string> $topicLocales
     * @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int,topics?:list<array<string,mixed>>,archive?:array<string,mixed>|null} */
    public function posts(string $locale, int $page = 1, ?string $listing = null, ?string $category = null, ?string $tag = null, array $topicLocales = [], bool $listingIdOnly = false): array
    {
        if ($page < 1 || $page > 999999) {
            throw new NotFoundHttpException();
        }
        [$sql, $values, $types] = $this->selection([] === $topicLocales ? [$locale] : $topicLocales);

        if (null !== $listing) {
            $owners = $this->listingOwners([$locale], $listing);
            $owner = $listingIdOnly
                ? array_find($owners, static fn (array $candidate): bool => $listing === $candidate['id'])
                : array_first($owners);

            if (null === $owner) {
                throw new NotFoundHttpException();
            }

            [$scopeSql, $scopeValues, $scopeTypes] = $this->listingScope($owner, [] === $topicLocales ? [$locale] : $topicLocales);
            $sql .= $scopeSql;
            $values = [...$values, ...$scopeValues];
            $types = [...$types, ...$scopeTypes];
        }

        // Chips count only the shown language; retain the wider scope for the selected topic's alternates.
        $topicValues = $values;
        $topicValues[0] = [$locale];
        $topics = [] === $topicLocales ? [] : $this->topics($sql, $topicValues, $types);
        $scope = [$sql, $values, $types];
        $sql .= ' AND r.locale = ?';
        $values[] = $locale;
        $types[] = Types::STRING;
        $archive = null;
        $membership = 'pt.term_id IN (SELECT t.id FROM blog_term t LEFT JOIN tree_node leaf ON leaf.id = t.node_id LEFT JOIN blog_term selected ON selected.id = ? LEFT JOIN tree_node ancestor ON ancestor.id = selected.node_id WHERE t.trashed = ? AND (t.id = selected.id OR (leaf.tree_key = ancestor.tree_key AND leaf.lft > ancestor.lft AND leaf.rgt < ancestor.rgt)))';

        foreach (['category' => $category, 'tag' => $tag] as $kind => $term) {
            if (null === $term) {
                continue;
            }

            if ([] !== $topicLocales) {
                $available = array_values(array_filter($topics, static fn (array $topic): bool => $topic['locale'] === $locale && $topic['kind'] === $kind));
                $archive = array_find($available, static fn (array $topic): bool => $topic['path'] === $term);

                if (null === $archive) {
                    $alias = $this->db->fetchOne('SELECT term_id FROM blog_term_alias WHERE locale = ? AND path = ? AND source_type IN (?)', [$locale, $term, 'tag' === $kind ? ['tag', 'slug'] : ['path', 'flat']], [Types::STRING, Types::STRING, ArrayParameterType::STRING]);
                    $current = array_find($available, static fn (array $topic): bool => $topic['id'] === $alias);
                    $archive = null === $current ? null : [...$current, 'redirectPath' => $current['path']];
                }
                $termId = $archive['id'] ?? false;
            } else {
                $paths = $this->taxonomy->paths($kind, $locale);
                $termId = isset($paths[$term]) ? $term : array_search($term, $paths, true);
            }

            if (false === $termId) {
                throw new NotFoundHttpException();
            }
            // Resolve the translated term/descendant set once, then use the membership index for both reads.
            $sql .= ' AND p.id IN (SELECT pt.page_id FROM page_' . $kind . ' pt JOIN blog_term_translation tt ON tt.term_id = pt.term_id AND tt.locale = ? WHERE ' . $membership . ')';
            $values = [...$values, $locale, $termId, false];
            $types = [...$types, Types::STRING, Types::STRING, Types::BOOLEAN];
        }

        foreach ($topics as $index => $topic) {
            unset($topics[$index]['steps']);
        }

        if (isset($archive['redirectPath'])) {
            $archive['translations'] = [];

            return ['items' => [], 'total' => 0, 'page' => 1, 'pages' => 1, 'topics' => $topics, 'archive' => $archive];
        }

        if (null !== $archive) {
            // Count this archive and probe only its selected term in the other languages in the same read.
            [$scopeSql, $scopeValues, $scopeTypes] = $scope;
            // Tags are flat. The outer translation join already checks the assigned tag in each language.
            // Categories also require a translation of the assigned descendant.
            $matches = 'tag' === $archive['kind']
                ? 'p.id IN (SELECT pt.page_id FROM page_tag pt JOIN blog_term t ON t.id = pt.term_id WHERE t.id = ? AND t.trashed = ?)'
                : '(r.locale,p.id) IN (SELECT tt.locale,pt.page_id FROM page_category pt JOIN blog_term_translation tt ON tt.term_id = pt.term_id WHERE ' . $membership . ')';
            $archiveCounts = 'WITH archive_counts AS (SELECT r.locale,COUNT(DISTINCT p.id) AS total' . $scopeSql . ' AND ' . $matches . ' GROUP BY r.locale) ';
            // MariaDB may run the aggregate again for every additional reference.
            $rows = $this->db->fetchAllAssociative($archiveCounts . 'SELECT eligible.total,t.id,t.kind,tt.locale,tt.name,tt.slug,at.slug AS ancestor_slug,a.trashed AS ancestor_trashed FROM archive_counts eligible JOIN blog_term t ON t.id = ? JOIN blog_term_translation tt ON tt.term_id = t.id AND tt.locale = eligible.locale LEFT JOIN tree_node node ON node.id = t.node_id LEFT JOIN tree_node ancestor ON ancestor.tree_key = node.tree_key AND ancestor.lft <= node.lft AND ancestor.rgt >= node.rgt LEFT JOIN blog_term a ON a.node_id = ancestor.id LEFT JOIN blog_term_translation at ON at.term_id = a.id AND at.locale = tt.locale ORDER BY tt.locale,ancestor.lft', [...$scopeValues, $archive['id'], false, $archive['id']], [...$scopeTypes, Types::STRING, Types::BOOLEAN, Types::STRING]);
            $total = (int) (array_column($rows, 'total', 'locale')[$locale] ?? 0);
            $archive['translations'] = $this->topicRows($rows);
        } else {
            $total = (int) $this->db->fetchOne('SELECT COUNT(*)' . $sql, $values, $types);
        }

        if (null !== $archive && 0 === $total) {
            throw new NotFoundHttpException();
        }
        $pages = max(1, (int) ceil($total / 20));

        if ($page > $pages) {
            throw new NotFoundHttpException();
        }
        $rows = $this->db->fetchAllAssociative('SELECT p.id,p.published_at,s.created_at AS updated_at,s.fields,r.path' . $sql . ' ORDER BY p.published_at DESC,p.id DESC LIMIT 20 OFFSET ' . (($page - 1) * 20), $values, $types);
        $ids = array_map(static fn (array $row): string => (string) $row['id'], $rows);
        $terms = $this->forPosts($ids, $locale);
        $alternates = [];

        if ([] !== $ids) {
            foreach ($this->db->fetchAllAssociative('SELECT r.page_id,r.locale,r.path FROM page_path r JOIN page_language_state l ON l.page_id = r.page_id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = l.page_id AND s.locale = l.locale AND s.kind = l.state WHERE r.page_id IN (?) AND r.current = ? ORDER BY r.locale', ['published', $ids, true], [Types::STRING, ArrayParameterType::STRING, Types::BOOLEAN]) as $alternate) {
                if ($this->languages->allows((string) $alternate['locale'])) {
                    $alternates[(string) $alternate['page_id']][] = ['locale' => (string) $alternate['locale'], 'path' => '/' . $alternate['locale'] . '/' . $alternate['path']];
                }
            }
        }
        $images = [];

        foreach ($rows as $row) {
            $fields = json_decode((string) $row['fields'], true, 16, \JSON_THROW_ON_ERROR);

            if (is_string($fields['teaserMediaId'] ?? null)) {
                $images[] = $fields['teaserMediaId'];
            }
        }
        $media = $this->media->publicImages(array_values(array_unique($images)), $locale);
        $items = [];

        foreach ($rows as $row) {
            $fields = json_decode((string) $row['fields'], true, 16, \JSON_THROW_ON_ERROR);
            $items[] = ['id' => (string) $row['id'], 'type' => 'post', 'locale' => $locale, 'title' => ContentContacts::omit((string) $fields['title']), 'excerpt' => ContentContacts::omit((string) $fields['excerpt']), 'path' => '/' . $locale . '/' . $row['path'], 'publishedAt' => EditorReads::date($row['published_at']), 'updatedAt' => EditorReads::date($row['updated_at']), 'teaserMedia' => $media[$fields['teaserMediaId'] ?? ''] ?? null, 'alternates' => $alternates[(string) $row['id']] ?? [], 'tags' => $terms[(string) $row['id']]['tag'] ?? [], 'categories' => $terms[(string) $row['id']]['category'] ?? []];
        }

        return ['items' => $items, 'total' => $total, 'page' => $page, 'pages' => $pages, ...([] === $topicLocales ? [] : ['topics' => $topics, 'archive' => $archive])];
    }

    /** The editor can prepare links before the first post goes live.
     * @return list<array{id:string,labels:array<string,string>,paths:array<string,string>}> */
    public function categoryChoices(): array
    {
        if (!$this->modules->isActive(ModuleRegistry::BLOG)) {
            return [];
        }
        $targets = [];
        $sql = "SELECT t.id,tt.locale,tt.name FROM blog_term t LEFT JOIN blog_term_translation tt ON tt.term_id = t.id WHERE t.kind = 'category' AND t.trashed = FALSE ORDER BY t.id,tt.locale";

        foreach ($this->db->fetchAllAssociative($sql) as $row) {
            $id = (string) $row['id'];
            $targets[$id] ??= ['id' => $id, 'labels' => [], 'paths' => []];

            if (null !== $row['locale']) {
                $targets[$id]['labels'][(string) $row['locale']] = (string) $row['name'];
            }
        }

        $paths = array_column($this->categoryTargets(array_keys($targets)), 'paths', 'id');

        foreach ($targets as $id => $target) {
            $targets[$id]['paths'] = $paths[$id] ?? [];
        }

        return array_values($targets);
    }

    /** Two reads, however many posts and listings there are: the listings with the category tree, then the posts of the categories.
     * PHP puts them together: joined in SQL, MariaDB ran one search per listing (#2723).
     * Both selections inline the Blog gate.
     *
     * @param list<string> $ids
     *
     * @return list<array{id:string,labels:array<string,string>,paths:array<string,string>}> */
    public function categoryTargets(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }
        $locales = $this->languages->enabled();
        [$owners, $values, $types] = $this->ownerQuery($locales);
        $sql = <<<SQL
            $owners
            SELECT 'listing' AS kind,id,locale,node_id,parent_id,path,tree_key,lft,rgt,hidden_left,include_sub_listings,members,FALSE AS trashed,'' AS name
            FROM owners
            UNION ALL
            SELECT 'category',t.id,tt.locale,n.id,n.parent_id,tt.slug,n.tree_key,n.lft,n.rgt,0,FALSE,'[]',t.trashed,tt.name
            FROM blog_term t JOIN tree_node n ON n.id = t.node_id LEFT JOIN blog_term_translation tt ON tt.term_id = t.id
            WHERE t.kind = 'category'
            ORDER BY id,locale
            SQL;
        $listings = $members = $categories = $texts = $targets = [];

        foreach ($this->db->fetchAllAssociative($sql, $values, $types) as $row) {
            $locale = (string) $row['locale'];

            if ('listing' === $row['kind']) {
                $listings[$locale][] = $row;
                $members[(string) $row['id']] ??= $this->memberIds((string) $row['members']);

                continue;
            }
            $node = (string) $row['node_id'];
            $categories[$node] = ['id' => (string) $row['id'], 'parent' => (string) $row['parent_id'], 'trashed' => EditorReads::flag($row['trashed'])];

            if ('' !== $locale) {
                $texts[$locale][$node] = ['name' => (string) $row['name'], 'slug' => (string) $row['path']];
            }
        }
        $covered = $this->coveredCategories($categories, $ids);

        if ([] === $listings || [] === $covered) {
            return [];
        }
        $direct = $chosen = [];

        foreach ($this->categoryPosts(array_keys($covered), array_values(array_unique(array_merge(...array_values($members)))), $locales) as $row) {
            if (!isset($covered[(string) $row['term_id']])) {
                continue;
            }
            ['node' => $assigned, 'requested' => $requested] = $covered[(string) $row['term_id']];
            $parent = (string) $row['parent_id'];
            $member = (string) $row['member_id'];

            foreach ($locales as $index => $locale) {
                // The assigned category itself needs a translation, not only the requested one above it.
                if (1 === (int) $row['language_' . $index] && isset($texts[$locale][$assigned])) {
                    $direct[$locale][$parent] = ($direct[$locale][$parent] ?? []) + $requested;

                    if ('' !== $member) {
                        $chosen[$locale][$member] = ($chosen[$locale][$member] ?? []) + $requested;
                    }
                }
            }
        }

        foreach ($listings as $locale => $ownersById) {
            $own = [];

            foreach ($ownersById as $owner) {
                $own[$owner['id']] = $direct[$locale][$owner['node_id']] ?? [];

                foreach ($members[$owner['id']] as $member) {
                    $own[$owner['id']] += $chosen[$locale][$member] ?? [];
                }
            }

            foreach ($ownersById as $owner) {
                $available = $own[$owner['id']];

                if (EditorReads::flag($owner['include_sub_listings'])) {
                    foreach ($ownersById as $sub) {
                        if ($this->contributes($owner, $sub)) {
                            $available += $own[$sub['id']];
                        }
                    }
                }

                foreach (array_keys($available) as $node) {
                    $id = $categories[$node]['id'];
                    $steps = isset($targets[$id]['paths'][$locale]) ? null : $this->categorySteps($categories, $texts[$locale], $node);

                    if (null !== $steps) {
                        $targets[$id]['id'] = $id;
                        $targets[$id]['labels'][$locale] = ContentContacts::omit($texts[$locale][$node]['name']);
                        $targets[$id]['paths'][$locale] = '/' . $locale . '/' . $owner['path'] . '/category/' . $steps;
                    }
                }
            }
        }

        return array_values($targets);
    }

    /** All public listing/tag counts share the topic bar's membership and aggregation.
     * @param array<string,array<string,string>> $paths
     *
     * @return list<array<string,mixed>> */
    public function listingTopics(array $paths): array
    {
        $locales = [];

        foreach ($paths as $translations) {
            $locales = [...$locales, ...array_keys($translations)];
        }
        $locales = array_values(array_unique($locales));

        if ([] === $locales) {
            return [];
        }
        $owners = $this->listingOwners($locales);
        $byListing = [];

        foreach ($owners as $owner) {
            $byListing[(string) $owner['id']][] = $owner;
        }

        if ([] === $byListing) {
            return [];
        }
        [$sql, $selectionValues, $selectionTypes] = $this->selection($locales);
        $eligible = $values = $types = [];

        foreach ($byListing as $id => $translations) {
            $locales = array_keys($paths[$id] ?? []);

            if ([] === $locales) {
                continue;
            }
            $selectionValues[0] = $locales;
            [$scope, $scopeValues, $scopeTypes] = $this->listingScope($translations[0], $locales, $owners);
            $eligible[] = 'SELECT ? AS listing_id,p.id,r.locale' . $sql . $scope . ' GROUP BY p.id,r.locale';
            $values = [...$values, $id, ...$selectionValues, ...$scopeValues];
            $types = [...$types, Types::STRING, ...$selectionTypes, ...$scopeTypes];
        }

        return [] === $eligible ? [] : $this->topicCounts(implode(' UNION ALL ', $eligible), $values, $types);
    }

    /** The published listing that a post leads back to: its own parent, else the deepest one that names it, then the lowest id.
     * A listing that shows the post only through a sub-listing does not count. */
    public function listingForPost(string $id, string $locale): ?string
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $rows = $this->db->fetchAllAssociative('SELECT p.members,n.id,r.path,leaf.parent_id FROM page p JOIN tree_node n ON n.id = p.node_id JOIN page_path r ON r.page_id = p.id AND r.locale = ? AND r.current = ? JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state JOIN page post ON post.id = ? JOIN tree_node leaf ON leaf.id = post.node_id WHERE p.type = ? AND p.trashed = ? AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?) ORDER BY CASE WHEN n.id = leaf.parent_id THEN 0 ELSE 1 END,n.depth DESC,p.id', [$locale, true, 'published', $id, 'listing', false, $now, $now], [Types::STRING, Types::BOOLEAN, Types::STRING, Types::STRING, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]);

        foreach ($rows as $row) {
            if ($row['id'] === $row['parent_id'] || in_array($id, $this->memberIds((string) $row['members']), true)) {
                return '/' . $locale . '/' . $row['path'];
            }
        }

        return null;
    }

    /** @param list<string> $ids
     * @return array<string,array<string,list<array<string,mixed>>>> */
    public function forPosts(array $ids, string $locale, ?string $listingPath = null): array
    {
        if ([] === $ids) {
            return [];
        }
        $result = [];
        $sql = 'SELECT pt.page_id,t.id,t.kind,tt.name,tt.slug,at.name AS ancestor_name,at.slug AS ancestor_slug,a.trashed AS ancestor_trashed FROM (SELECT page_id,term_id FROM page_tag UNION ALL SELECT page_id,term_id FROM page_category) pt JOIN blog_term t ON t.id = pt.term_id JOIN blog_term_translation tt ON tt.term_id = t.id AND tt.locale = ? LEFT JOIN tree_node node ON node.id = t.node_id LEFT JOIN tree_node ancestor ON ancestor.tree_key = node.tree_key AND ancestor.lft <= node.lft AND ancestor.rgt >= node.rgt LEFT JOIN blog_term a ON a.node_id = ancestor.id LEFT JOIN blog_term_translation at ON at.term_id = a.id AND at.locale = tt.locale WHERE pt.page_id IN (?) AND t.trashed = ? ORDER BY t.id,ancestor.lft';
        $terms = [];
        $invalid = [];

        foreach ($this->db->fetchAllAssociative($sql, [$locale, $ids, false], [Types::STRING, ArrayParameterType::STRING, Types::BOOLEAN]) as $row) {
            $key = $row['page_id'] . ':' . $row['id'];
            $terms[$key] ??= ['pageId' => (string) $row['page_id'], 'kind' => (string) $row['kind'], 'id' => (string) $row['id'], 'name' => ContentContacts::omit((string) $row['name']), 'slug' => (string) $row['slug'], 'path' => ''];

            if ('category' === $row['kind']) {
                if (null === $row['ancestor_slug'] || EditorReads::flag($row['ancestor_trashed'])) {
                    $invalid[$key] = true;
                }
                $terms[$key]['path'] .= ('' === $terms[$key]['path'] ? '' : '/') . $row['ancestor_slug'];

                if (null !== $listingPath) {
                    $terms[$key]['breadcrumb'][] = ['name' => ContentContacts::omit((string) $row['ancestor_name']), 'href' => $listingPath . '/category/' . $terms[$key]['path']];
                }
            } else {
                $terms[$key]['path'] = (string) $row['slug'];
            }
        }

        foreach (array_diff_key($terms, $invalid) as $term) {
            $pageId = $term['pageId'];
            $kind = $term['kind'];
            unset($term['pageId'], $term['kind']);
            $result[$pageId][$kind][] = $term;
        }

        return $result;
    }

    public function terms(string $locale, string $kind): array
    {
        if (!in_array($kind, ['category', 'tag'], true)) {
            throw new \InvalidArgumentException('Unknown taxonomy.');
        }
        [$sql, $values, $types] = $this->selection([$locale]);
        $paths = $this->taxonomy->paths($kind, $locale);
        $categoryJoin = 'category' === $kind ? ' JOIN blog_term owned ON owned.id = pt.term_id AND owned.trashed = FALSE JOIN blog_term_translation member_translation ON member_translation.term_id = owned.id AND member_translation.locale = r.locale LEFT JOIN tree_node leaf ON leaf.id = owned.node_id JOIN blog_term t ON t.kind = owned.kind AND (t.id = owned.id OR EXISTS (SELECT 1 FROM tree_node ancestor WHERE ancestor.id = t.node_id AND ancestor.tree_key = leaf.tree_key AND ancestor.lft < leaf.lft AND ancestor.rgt > leaf.rgt)) AND t.trashed = FALSE' : ' JOIN blog_term t ON t.id = pt.term_id AND t.trashed = FALSE';
        $rows = $this->db->fetchAllAssociative('SELECT t.id,tt.name,tt.slug,COUNT(DISTINCT p.id) AS total' . str_replace(' WHERE p.type', ' JOIN page_' . $kind . ' pt ON pt.page_id = p.id' . $categoryJoin . ' JOIN blog_term_translation tt ON tt.term_id = t.id AND tt.locale = r.locale WHERE p.type', $sql) . ' GROUP BY t.id,tt.name,tt.slug ORDER BY tt.name,t.id', $values, $types);

        return array_values(array_map(static fn (array $row): array => ['id' => (string) $row['id'], 'path' => $paths[(string) $row['id']], 'locale' => $locale, 'name' => ContentContacts::omit((string) $row['name']), 'slug' => (string) $row['slug'], 'count' => (int) $row['total']], array_filter($rows, static fn (array $row): bool => isset($paths[(string) $row['id']]))));
    }

    /** The categories that can put a post into a requested one: itself and those below it.
     * @param array<string,array{id:string,parent:string,trashed:bool}> $categories by node
     * @param list<string>                                              $ids
     *
     * @return array<string,array{node:string,requested:array<string,true>}> by category */
    private function coveredCategories(array $categories, array $ids): array
    {
        $ids = array_fill_keys($ids, true);
        $covered = [];

        foreach ($categories as $assigned => $category) {
            if ($category['trashed']) {
                continue;
            }
            $requested = [];

            for ($node = $assigned; isset($categories[$node]); $node = $categories[$node]['parent']) {
                if (isset($ids[$categories[$node]['id']]) && !$categories[$node]['trashed']) {
                    $requested[$node] = true;
                }
            }

            if ([] !== $requested) {
                $covered[$category['id']] = ['node' => $assigned, 'requested' => $requested];
            }
        }

        return $covered;
    }

    /** Null when a step lies in the trash or has no translation in this language.
     * @param array<string,array{id:string,parent:string,trashed:bool}> $categories by node
     * @param array<string,array{name:string,slug:string}>              $texts      by node */
    private function categorySteps(array $categories, array $texts, string $node): ?string
    {
        $steps = [];

        for (; '' !== $node; $node = $categories[$node]['parent']) {
            if (!isset($categories[$node], $texts[$node]) || $categories[$node]['trashed']) {
                return null;
            }
            array_unshift($steps, $texts[$node]['slug']);
        }

        return implode('/', $steps);
    }

    /** The published posts of these categories by parent node; only a post that a listing names keeps its id.
     * Each post is checked once and carries one flag per language: rows per language or per category would repeat the check.
     * It comes with all its categories. Naming the wanted ones a second time led PostgreSQL to read the whole table per post.
     *
     * @param list<string> $categories
     * @param list<string> $members
     * @param list<string> $locales
     *
     * @return list<array<string,mixed>> */
    private function categoryPosts(array $categories, array $members, array $locales): array
    {
        [$selection, $values, $types] = $this->selection($locales, checkModule: false);
        // The node is the same in every language, so it is read after the languages are folded.
        $selection = str_replace(' JOIN tree_node n ON n.id = p.node_id', '', $selection);
        $flags = $columns = [];

        foreach (array_keys($locales) as $index) {
            $flags[] = 'MAX(CASE WHEN r.locale = ? THEN 1 ELSE 0 END) AS language_' . $index;
            $columns[] = 'post.language_' . $index;
        }
        $flags = implode(',', $flags);
        $columns = implode(',', $columns);
        $sql = <<<SQL
            SELECT DISTINCT n.parent_id,pc.term_id,CASE WHEN post.id IN (?) THEN post.id END AS member_id,$columns
            FROM (
                SELECT p.id,p.node_id,$flags
                $selection AND p.id IN (SELECT page_id FROM page_category WHERE term_id IN (?))
                GROUP BY p.id,p.node_id
            ) post
            JOIN tree_node n ON n.id = post.node_id
            JOIN page_category pc ON pc.page_id = post.id
            SQL;

        return $this->db->fetchAllAssociative(
            $sql,
            [$members, ...$locales, ...$values, $categories],
            [ArrayParameterType::STRING, ...array_fill(0, count($locales), Types::STRING), ...$types, ArrayParameterType::STRING],
        );
    }

    /** @param array<string,mixed> $owner
     * @param array<string,mixed> $sub */
    private function contributes(array $owner, array $sub): bool
    {
        return $sub['tree_key'] === $owner['tree_key'] && (int) $sub['lft'] > (int) $owner['lft'] && (int) $sub['rgt'] < (int) $owner['rgt'] && (int) $sub['hidden_left'] <= (int) $owner['lft'];
    }

    /** @param list<string> $locales
     * @param array<string,mixed>|null $parent
     *
     * @return list<array<string,mixed>> */
    private function listingOwners(array $locales, ?string $listing = null, ?array $parent = null): array
    {
        [$sql, $values, $types] = $this->ownerQuery($locales, $listing, $parent);

        return $this->db->fetchAllAssociative($sql . ' SELECT * FROM owners ORDER BY id,locale', $values, $types);
    }

    /** @param list<string> $locales
     * @param array<string,mixed>|null $parent
     *
     * @return array{string,list<mixed>,list<string|ArrayParameterType>} */
    private function ownerQuery(array $locales, ?string $listing = null, ?array $parent = null): array
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $values = [$locales, true, 'published', 'listing', false, $now, $now];
        $types = [ArrayParameterType::STRING, Types::BOOLEAN, Types::STRING, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE];
        $filter = $this->types->sql();

        if (null !== $listing) {
            $filter .= ' AND (p.id = ? OR r.path = ?)';
            $values[] = $listing;
            $values[] = $listing;
            $types[] = Types::STRING;
            $types[] = Types::STRING;
        }

        if (null !== $parent) {
            $filter .= ' AND n.tree_key = ? AND n.lft > ? AND n.rgt < ?';
            $values[] = $parent['tree_key'];
            $values[] = $parent['lft'];
            $values[] = $parent['rgt'];
            $types[] = Types::STRING;
            $types[] = Types::INTEGER;
            $types[] = Types::INTEGER;
        }

        // Walk only the parent chains of eligible listings. A hidden root still owns its own posts.
        $sql = <<<SQL
            WITH RECURSIVE listings AS (
                SELECT p.id,p.members,p.include_sub_listings,r.locale,r.path,n.id AS node_id,n.tree_key,n.lft,n.rgt,n.parent_id
                FROM page p
                JOIN tree_node n ON n.id = p.node_id
                JOIN page_path r ON r.page_id = p.id AND r.locale IN (?) AND r.current = ?
                JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ?
                JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state
                WHERE p.type = ? AND p.trashed = ? AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?) AND $filter
            ), lineage AS (
                SELECT DISTINCT node_id,node_id AS ancestor_id,parent_id,lft FROM listings
                UNION ALL
                SELECT a.node_id,n.id,n.parent_id,n.lft FROM lineage a JOIN tree_node n ON n.id = a.parent_id
            ), hidden AS (
                SELECT a.node_id,MAX(a.lft) AS hidden_left FROM lineage a
                JOIN navigation_entry e ON e.id = a.ancestor_id WHERE e.visible = FALSE GROUP BY a.node_id
            ), owners AS (
                SELECT l.*,h.hidden_left FROM listings l LEFT JOIN hidden h ON h.node_id = l.node_id
            )
            SQL;

        return [$sql, $values, $types];
    }

    /** @return list<string> */
    private function memberIds(string $json): array
    {
        $members = json_decode($json, true, 8, \JSON_THROW_ON_ERROR);

        if (!is_array($members)) {
            throw new \UnexpectedValueException('Invalid listing membership.');
        }

        return array_values(array_filter($members, is_string(...)));
    }

    /** @param array<string,mixed> $owner
     * @param list<string>                   $locales
     * @param list<array<string,mixed>>|null $owners
     *
     * @return array{string,list<mixed>,list<string|ArrayParameterType>} */
    private function listingScope(array $owner, array $locales, ?array $owners = null): array
    {
        $members = $this->memberIds((string) $owner['members']);

        $extra = $extraValues = $extraTypes = [];

        if (EditorReads::flag($owner['include_sub_listings'])) {
            $nested = [];

            // Match direct children and explicit members in each eligible listing language.
            foreach ($owners ?? $this->listingOwners($locales, parent: $owner) as $sub) {
                if (!in_array($sub['locale'], $locales, true) || !$this->contributes($owner, $sub)) {
                    continue;
                }

                $node = (string) $sub['node_id'];
                $nested[$node]['locales'][] = $sub['locale'];
                $nested[$node]['members'] ??= $this->memberIds((string) $sub['members']);
            }

            foreach ($nested as $node => $listing) {
                $extra[] = '(r.locale IN (?) AND (n.parent_id = ? OR p.id IN (?)))';
                $extraValues[] = $listing['locales'];
                $extraValues[] = $node;
                $extraValues[] = $listing['members'];
                $extraTypes[] = ArrayParameterType::STRING;
                $extraTypes[] = Types::STRING;
                $extraTypes[] = ArrayParameterType::STRING;
            }
        }
        $sql = ' AND (p.id IN (?) OR n.parent_id = ?' . ([] === $extra ? '' : ' OR ' . implode(' OR ', $extra)) . ')';
        $values = [$members, $owner['node_id'], ...$extraValues];
        $types = [ArrayParameterType::STRING, Types::STRING, ...$extraTypes];

        return [$sql, $values, $types];
    }

    /** One term read for both kinds and the requested listing languages, including category ancestors.
     * @param list<mixed>                     $values
     * @param list<string|ArrayParameterType> $types
     *
     * @return list<array<string,mixed>> */
    private function topics(string $sql, array $values, array $types): array
    {
        // Resolve published membership once per language before expanding category ancestors.
        return $this->topicCounts("SELECT '' AS listing_id,p.id,r.locale" . $sql . ' GROUP BY p.id,r.locale', $values, $types);
    }

    /** @param list<mixed> $values
     * @param list<string|ArrayParameterType> $types
     *
     * @return list<array<string,mixed>> */
    private function topicCounts(string $eligible, array $values, array $types): array
    {
        $eligible = 'WITH eligible AS (' . $eligible . ') ';
        $counts = [];

        foreach (['tag', 'category'] as $kind) {
            $termId = 'tag' === $kind ? 'pt.term_id' : 't.id';
            $termJoin = 'tag' === $kind ? '' : ' JOIN blog_term owned ON owned.id = pt.term_id AND owned.trashed = FALSE JOIN tree_node leaf ON leaf.id = owned.node_id JOIN tree_node ancestor ON ancestor.tree_key = leaf.tree_key AND ancestor.lft <= leaf.lft AND ancestor.rgt >= leaf.rgt JOIN blog_term t ON t.node_id = ancestor.id AND t.kind = owned.kind';
            $counts[] = 'SELECT ' . $termId . ' AS id,r.listing_id,r.locale,COUNT(DISTINCT r.id) AS total FROM eligible r JOIN page_' . $kind . ' pt ON pt.page_id = r.id JOIN blog_term_translation member_translation ON member_translation.term_id = pt.term_id AND member_translation.locale = r.locale' . $termJoin . ' GROUP BY ' . $termId . ',r.listing_id,r.locale';
        }
        $rows = $this->db->fetchAllAssociative($eligible . 'SELECT counted.*,t.kind,t.node_id,tt.name,tt.slug,at.name AS ancestor_name,at.slug AS ancestor_slug,a.trashed AS ancestor_trashed FROM (' . implode(' UNION ALL ', $counts) . ') counted JOIN blog_term t ON t.id = counted.id AND t.trashed = FALSE JOIN blog_term_translation tt ON tt.term_id = t.id AND tt.locale = counted.locale LEFT JOIN tree_node node ON node.id = t.node_id LEFT JOIN tree_node ancestor ON ancestor.tree_key = node.tree_key AND ancestor.lft <= node.lft AND ancestor.rgt >= node.rgt LEFT JOIN blog_term a ON a.node_id = ancestor.id LEFT JOIN blog_term_translation at ON at.term_id = a.id AND at.locale = counted.locale ORDER BY t.kind,tt.name,counted.id,counted.locale,counted.listing_id,ancestor.lft', $values, $types);

        return $this->topicRows($rows);
    }

    /** @param list<array<string,mixed>> $rows
     * @return list<array<string,mixed>> */
    private function topicRows(array $rows): array
    {
        $topics = $invalid = [];

        foreach ($rows as $row) {
            $key = ($row['listing_id'] ?? '') . ':' . $row['id'] . ':' . $row['locale'];
            $topics[$key] ??= ['id' => (string) $row['id'], 'kind' => (string) $row['kind'], 'locale' => (string) $row['locale'], 'name' => ContentContacts::omit((string) $row['name']), 'slug' => (string) $row['slug'], 'count' => (int) $row['total'], 'path' => ''];

            if ('' !== ($row['listing_id'] ?? '')) {
                $topics[$key]['listingId'] = (string) $row['listing_id'];
            }

            if ('category' === $row['kind']) {
                if (null === $row['ancestor_slug'] || EditorReads::flag($row['ancestor_trashed'])) {
                    $invalid[$key] = true;
                }
                $topics[$key]['path'] .= ('' === $topics[$key]['path'] ? '' : '/') . $row['ancestor_slug'];

                if ('' === ($row['listing_id'] ?? null)) {
                    $topics[$key]['steps'][] = ['name' => ContentContacts::omit((string) $row['ancestor_name']), 'path' => $topics[$key]['path']];
                }
            } else {
                $topics[$key]['path'] = (string) $row['slug'];
            }
        }

        return array_values(array_diff_key($topics, $invalid));
    }

    /** @param list<string> $locales
     * @return array{0:string,1:list<mixed>,2:list<string|ArrayParameterType>} */
    private function selection(array $locales, bool $checkModule = true): array
    {
        $unavailableLanguage = [] === $locales || array_any($locales, fn (string $locale): bool => !$this->languages->allows($locale));
        $unavailableModule = $checkModule && !$this->modules->isActive(ModuleRegistry::BLOG);

        if ($unavailableLanguage || $unavailableModule) {
            throw new NotFoundHttpException();
        }
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));

        return [' FROM page p JOIN page_path r ON r.page_id = p.id AND r.locale IN (?) AND r.current = ? JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state JOIN tree_node n ON n.id = p.node_id WHERE p.type = ? AND p.trashed = ? AND p.published_at IS NOT NULL AND p.published_at <= ? AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?) AND ' . $this->types->sql(), [$locales, true, 'published', 'post', false, $now, $now, $now], [ArrayParameterType::STRING, Types::BOOLEAN, Types::STRING, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]];
    }
}
