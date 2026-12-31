<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\PlannedTime;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Four set reads (counts, selection, language rows), independent of list size; no block bodies. */
final readonly class PageListRead
{
    public function __construct(private Connection $db, private EditorReads $editor, private SiteLanguages $languages, private PublishedTypes $types, private Clock $clock)
    {
    }

    /** @param array<string,mixed> $query
     * @return array{items:list<array<string,mixed>>,total:int,activeTotal:int,trashTotal:int,page:int,pages:int} */
    public function read(array $query, bool $contentRead = false): array
    {
        EditorInput::members($query, ['search', 'category', 'tag', 'type', 'state', 'language', 'status', 'sort', 'direction', 'page', 'pageSize', 'locale']);
        $search = EditorInput::text($query['search'] ?? '', 'search', 120);
        $type = $this->choice($query, 'type', ['', 'page', 'post', 'listing', 'blog', 'news']);
        $state = $this->choice($query, 'state', ['', 'published', 'changes', 'scheduled', 'expired', 'draft', 'absent', 'not_planned']);
        $language = $this->choice($query, 'language', ['', ...$this->locales()]);
        $trash = 'trash' === $this->choice($query, 'status', ['', 'trash']);
        $sort = $this->choice($query, 'sort', ['post' === $type ? 'publication' : 'changed', 'changed', 'publication', 'title', 'type', 'state']);
        $direction = $this->choice($query, 'direction', [in_array($sort, ['changed', 'publication'], true) ? 'desc' : 'asc', 'asc', 'desc']);
        $page = $this->number($query['page'] ?? '1', 'page', 999999);
        $size = $this->number($query['pageSize'] ?? '25', 'pageSize', 100);
        $preferredLocales = $this->editor->usageLocales();
        [$preferred, $fallback] = array_pad($preferredLocales, 2, $preferredLocales[0]);
        $where = 'p.trashed = ? AND ' . $this->types->sql();
        $values = [$trash];
        $bindings = [Types::BOOLEAN];

        if ($trash && ('' !== $state || '' !== $language)) {
            EditorInput::fail('status', 'trash_filters');
        }

        if ('' !== $type) {
            $where .= in_array($type, ['blog', 'news'], true) ? ' AND p.type = \'listing\' AND p.listing_type = ?' : ' AND p.type = ?';
            $values[] = $type;
            $bindings[] = Types::STRING;
        }

        foreach (['category' => 'page_category', 'tag' => 'page_tag'] as $key => $table) {
            if (!array_key_exists($key, $query)) {
                continue;
            }

            // Imported terms can have version-five identifiers. Match the same direct links as the term count.
            if ('post' !== $type || !is_string($query[$key]) || !Uuid::isValid($query[$key])) {
                EditorInput::fail($key, 'invalid');
            }
            $where .= " AND p.id IN (SELECT page_id FROM $table WHERE term_id = ?)";
            $values[] = strtolower($query[$key]);
            $bindings[] = Types::STRING;
        }

        if ('' !== $search) {
            $search = ComposedText::of($search);
            $needle = '%' . strtr(mb_strtolower($search, 'UTF-8'), ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
            // Match the existing blog search: SQLite LOWER/LIKE only fold ASCII, so include Unicode spellings.
            $variants = array_values(array_unique([mb_strtolower($search, 'UTF-8'), $search, mb_strtoupper($search, 'UTF-8'), mb_convert_case($search, MB_CASE_TITLE, 'UTF-8')]));
            $matches = ["LOWER(t.slug) LIKE ? ESCAPE '!'"];
            $values[] = $needle;
            $bindings[] = Types::STRING;

            foreach ($variants as $variant) {
                $matches[] = "t.search_text LIKE ? ESCAPE '!' OR LOWER(t.title) LIKE ? ESCAPE '!' OR LOWER(t.excerpt) LIKE ? ESCAPE '!'";
                $literal = '%' . strtr($variant, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
                $values[] = $literal;
                $values[] = $literal;
                $values[] = $literal;
                $bindings[] = Types::STRING;
                $bindings[] = Types::STRING;
                $bindings[] = Types::STRING;
            }
            $where .= ' AND (p.id IN (SELECT t.page_id FROM page_translation t WHERE ' . implode(' OR ', $matches) . ')';

            if ($contentRead) {
                $where .= " OR p.id IN (SELECT pc.page_id FROM page_content pc JOIN content c ON c.id = pc.content_id AND c.trashed = FALSE JOIN content_block b ON b.content_id = pc.content_id JOIN content_block_text bt ON bt.block_id = b.block_id WHERE bt.search_text LIKE ? ESCAPE '!')";
                $values[] = $needle;
                $bindings[] = Types::STRING;
            }
            $where .= ')';
        }
        // The other view, the trash or the list, knows neither state nor language: its number tells what stands there.
        $other = ['SELECT COUNT(*) FROM page p WHERE ' . $where, [!$trash, ...array_slice($values, 1)], $bindings];
        $cte = $this->languageSql();

        // Post totals use one effective state per record until a language is selected.
        $postTotal = 'post' === $type && '' === $language && in_array($state, ['scheduled', 'published', 'draft'], true);

        if ('expired' === $state || $postTotal) {
            $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
            $where .= ' AND p.id IN (SELECT id FROM (' . DashboardSummary::pageStatesSql($this->types) . ') states WHERE kind = ? AND state = ?)';
            $values[] = $now;
            $values[] = $now;
            $values[] = $now;
            $bindings[] = Types::DATETIME_IMMUTABLE;
            $bindings[] = Types::DATETIME_IMMUTABLE;
            $bindings[] = Types::DATETIME_IMMUTABLE;
            $values[] = 'post' === $type ? 'post' : 'page';
            $values[] = $state;
            $bindings[] = Types::STRING;
            $bindings[] = Types::STRING;
            // Expiry applies to the page. A selected language must have a published version.
            $state = '' === $language ? '' : 'published';
        }

        if ('' !== $state || '' !== $language) {
            $where .= ' AND p.id IN (SELECT page_id FROM languages WHERE locale IN (?)' . ('' === $state ? " AND state NOT IN ('absent', 'not_planned')" : ('changes' === $state ? ' AND changed = 1 AND state = \'published\'' : ' AND state = ?')) . ')';
            $values[] = '' === $language ? $this->locales() : [$language];
            $bindings[] = ArrayParameterType::STRING;

            if ('' !== $state && 'changes' !== $state) {
                $values[] = $state;
                $bindings[] = Types::STRING;
            }
        }
        $total = (int) $this->db->fetchOne($cte . 'SELECT COUNT(*) FROM page p WHERE ' . $where, $values, $bindings);
        $otherTotal = (int) $this->db->fetchOne(...$other);
        $order = match ($sort) {
            'publication' => 'CASE WHEN p.published_at IS NULL THEN 1 ELSE 0 END ASC, p.published_at',
            'title'       => 'LOWER(t.title)',
            'type'        => 'p.type ' . strtoupper($direction) . ', p.listing_type',
            'state'       => 'state_order.first_state',
            default       => 'p.updated_at',
        };
        $selection = rtrim($cte) . ', ranked_translations AS (SELECT t.*, ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY CASE WHEN locale = ? THEN 0 WHEN locale = ? THEN 1 ELSE 2 END, locale) AS title_rank FROM page_translation t) ';
        $sql = $selection . 'SELECT p.id,p.version,p.type,p.listing_type,p.trashed,p.node_id,n.tree_key,n.lft,n.rgt,p.updated_at,p.published_at,t.title,t.locale,r.path FROM page p JOIN tree_node n ON n.id = p.node_id LEFT JOIN ranked_translations t ON t.page_id = p.id AND t.title_rank = 1 LEFT JOIN page_path r ON r.page_id = p.id AND r.locale = t.locale AND r.current = TRUE ' . ('state' === $sort ? ' LEFT JOIN (SELECT page_id, MIN(CASE WHEN state = \'published\' AND changed = 0 THEN 0 WHEN state = \'published\' THEN 1 WHEN state = \'scheduled\' THEN 2 WHEN state = \'draft\' THEN 3 ELSE 4 END) AS first_state FROM languages GROUP BY page_id) state_order ON state_order.page_id = p.id' : '') . ' WHERE ' . $where . ' ORDER BY ' . $order . ' ' . strtoupper($direction) . ('publication' === $sort ? ',p.id DESC' : ',p.id') . ' LIMIT ' . $size . ' OFFSET ' . (($page - 1) * $size);
        $rows = $this->db->fetchAllAssociative($sql, [$preferred, $fallback, ...$values], [Types::STRING, Types::STRING, ...$bindings]);
        $ids = array_map(static fn (array $row): string => (string) $row['id'], $rows);
        $languages = $publicPaths = $plannedPaths = $descendants = [];

        if ([] !== $ids) {
            $languageRows = $this->db->fetchAllAssociative($cte . 'SELECT l.*,page_descendants.page_id AS descendant_page' . EditorPathRead::COLUMNS . ' FROM languages l LEFT JOIN (' . EditorReads::PAGE_DESCENDANTS_SQL . ') page_descendants ON page_descendants.page_id = l.page_id' . EditorPathRead::joins('l') . ' WHERE l.page_id IN (?) ORDER BY l.page_id,l.locale,ancestor.lft', [$ids, $ids], [ArrayParameterType::STRING, ArrayParameterType::STRING]);
            $plannedPaths = EditorPathRead::paths($languageRows);

            foreach ($languageRows as $row) {
                $descendants[(string) $row['page_id']] = null !== $row['descendant_page'];

                if ($this->languages->allows((string) $row['locale'])) {
                    if ('published' === $row['state'] && null !== $row['path']) {
                        $publicPaths[(string) $row['page_id']][(string) $row['locale']] = '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path']);
                    }
                    $languages[(string) $row['page_id']][(string) $row['locale']] = ['locale' => (string) $row['locale'], 'version' => (int) $row['version'], 'state' => (string) $row['state'], 'unpublishedChanges' => 1 === (int) $row['changed'], 'overdue' => 'scheduled' === $row['state'] && PlannedTime::missed(EditorReads::instant($row['publish_at']), $this->clock->now())];
                }
            }
        }
        $items = [];

        foreach ($rows as $row) {
            $id = (string) $row['id'];
            $planned = $plannedPaths[$id][(string) $row['locale']] ?? null;
            $path = null === $planned ? null : '/' . $row['locale'] . ('' === $planned ? '' : '/' . $planned);
            $items[] = ['id' => $id, 'version' => (int) $row['version'], 'publicationRevision' => EditorReads::publicationRevision($languages[$id] ?? []), 'type' => (string) $row['type'], 'listingType' => $row['listing_type'], 'home' => '' === $planned, 'hasDescendants' => $descendants[$id] ?? false, 'trashed' => EditorReads::flag($row['trashed']), 'title' => (string) $row['title'], 'path' => $path, 'locale' => $row['locale'], 'fallbackLocale' => $preferred === $row['locale'] ? null : $row['locale'], 'languages' => array_values($languages[$id] ?? []), 'entryId' => (string) $row['node_id'], 'root' => (string) $row['tree_key'], 'publicUrl' => $trash ? null : ($publicPaths[$id][(string) $row['locale']] ?? $publicPaths[$id][$fallback] ?? array_first($publicPaths[$id] ?? [])), 'publishedAt' => EditorReads::date($row['published_at']), 'updatedAt' => EditorReads::date($row['updated_at'])];
        }

        return ['items' => $items, 'total' => $total, 'activeTotal' => $trash ? $otherTotal : $total, 'trashTotal' => $trash ? $total : $otherTotal, 'page' => $page, 'pages' => max(1, (int) ceil($total / $size))];
    }

    /** No JSON body column is selected; digests are maintained by the existing save/publication writers. */
    private function languageSql(): string
    {
        $locales = implode(' UNION ALL ', array_map(static fn (string $locale): string => "SELECT '$locale' AS locale", $this->locales()));

        return "WITH locales AS ($locales), content_changes AS (SELECT DISTINCT pc.page_id,l.locale FROM page_content pc JOIN content c ON c.id = pc.content_id AND c.trashed = FALSE JOIN content_language_state l ON l.content_id = pc.content_id JOIN content_snapshot d ON d.id = l.draft_snapshot_id LEFT JOIN content_snapshot s ON s.id = l.published_snapshot_id WHERE s.id IS NULL OR d.digest <> s.digest), languages AS (SELECT p.id AS page_id,locales.locale,r.path,COALESCE(l.version,0) AS version,COALESCE(l.state,CASE WHEN t.page_id IS NULL THEN 'absent' ELSE 'draft' END) AS state,l.publish_at,CASE WHEN l.state = 'published' AND (d.digest <> s.digest OR cc.page_id IS NOT NULL) THEN 1 ELSE 0 END AS changed FROM page p CROSS JOIN locales LEFT JOIN page_translation t ON t.page_id = p.id AND t.locale = locales.locale LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = locales.locale LEFT JOIN page_snapshot d ON d.id = l.draft_snapshot_id LEFT JOIN page_snapshot s ON s.id = l.published_snapshot_id LEFT JOIN content_changes cc ON cc.page_id = p.id AND cc.locale = locales.locale LEFT JOIN page_path r ON r.page_id = p.id AND r.locale = locales.locale AND r.current = TRUE) ";
    }

    /** @return list<string> */
    private function locales(): array
    {
        return array_values(array_filter(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], $this->languages->allows(...)));
    }

    /** @param array<string,mixed> $query
     * @param non-empty-list<string> $choices */
    private function choice(array $query, string $key, array $choices): string
    {
        $value = $query[$key] ?? $choices[0];

        if (!is_string($value) || !in_array($value, $choices, true)) {
            EditorInput::fail($key, 'invalid');
        }

        return $value;
    }
    private function number(mixed $value, string $key, int $max): int
    {
        if (!is_scalar($value) || 1 !== preg_match('/^[1-9][0-9]{0,5}$/D', (string) $value) || (int) $value > $max) {
            EditorInput::fail($key, 'invalid');
        }

        return (int) $value;
    }
}
