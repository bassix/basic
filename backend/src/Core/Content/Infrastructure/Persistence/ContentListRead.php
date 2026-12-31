<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ComposedText;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Selection shared by the Contents list and the page editor's picker. */
final readonly class ContentListRead
{
    public const string USAGES = 'SELECT pc.content_id, pc.page_id FROM (SELECT content_id,page_id FROM page_content UNION SELECT content_id,page_id FROM page_public_content) pc JOIN page p ON p.id = pc.page_id WHERE p.trashed = FALSE';

    public const string LANGUAGES = "SELECT t.content_id,t.locale,COALESCE(l.state,'draft') AS state,CASE WHEN l.state = 'published' AND d.digest <> s.digest THEN 1 ELSE 0 END AS changed FROM (SELECT b.content_id,t.locale FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id UNION SELECT content_id,locale FROM content_language_state) t LEFT JOIN content_language_state l ON l.content_id = t.content_id AND l.locale = t.locale LEFT JOIN content_snapshot d ON d.id = l.draft_snapshot_id LEFT JOIN content_snapshot s ON s.id = l.published_snapshot_id";

    public function __construct(private Connection $db, private SiteLanguages $languages)
    {
    }

    /** @param array<string,mixed> $query
     * @return array{ids:list<string>,total:int,activeTotal:int,trashTotal:int,page:int,pages:int} */
    public function select(array $query): array
    {
        EditorInput::members($query, ['search', 'type', 'usage', 'state', 'language', 'status', 'sort', 'direction', 'page', 'pageSize', 'locale']);
        $search = EditorInput::text($query['search'] ?? '', 'search', 120);
        $this->choice($query, 'type', ['', 'section']);
        $usage = $this->choice($query, 'usage', ['', 'used', 'unused']);
        $state = $this->choice($query, 'state', ['', 'published', 'changes', 'draft']);
        $locales = array_values(array_filter(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], $this->languages->allows(...)));
        $language = $this->choice($query, 'language', ['', ...$locales]);
        $trash = 'trash' === $this->choice($query, 'status', ['', 'trash']);
        $sort = $this->choice($query, 'sort', ['changed', 'name', 'usage']);
        $direction = $this->choice($query, 'direction', ['changed' === $sort ? 'desc' : 'asc', 'asc', 'desc']);
        $page = $this->number($query['page'] ?? '1', 'page', 999999);
        $size = $this->number($query['pageSize'] ?? '25', 'pageSize', 100);

        if ($trash && ('' !== $usage || '' !== $state || '' !== $language)) {
            EditorInput::fail('status', 'trash_filters');
        }
        $where = 'c.trashed = ?';
        $values = [$trash];
        $types = [Types::BOOLEAN];

        if ('' !== $search) {
            $search = ComposedText::of($search);
            $needle = '%' . strtr(mb_strtolower($search, 'UTF-8'), ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
            $where .= " AND (c.search_name LIKE ? ESCAPE '!' OR c.id IN (SELECT b.content_id FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id WHERE t.search_text LIKE ? ESCAPE '!'))";
            $values[] = $needle;
            $values[] = $needle;
            $types[] = Types::STRING;
            $types[] = Types::STRING;
        }
        // The other view, the trash or the list, knows only the search: its number tells what stands there.
        $other = ['SELECT COUNT(*) FROM content c WHERE ' . $where, [!$trash, ...array_slice($values, 1)], $types];

        if ('' !== $usage) {
            $where .= ' AND u.use_count IS ' . ('used' === $usage ? 'NOT ' : '') . 'NULL';
        }

        if ('' !== $state || '' !== $language) {
            $where .= ' AND c.id IN (SELECT l.content_id FROM languages l WHERE l.locale IN (?)' . ('' === $state ? " AND l.state NOT IN ('absent','not_planned')" : ('changes' === $state ? " AND l.state = 'published' AND l.changed = 1" : ' AND l.state = ?')) . ')';
            $values[] = '' === $language ? $locales : [$language];
            $types[] = ArrayParameterType::STRING;

            if ('' !== $state && 'changes' !== $state) {
                $values[] = $state;
                $types[] = Types::STRING;
            }
        }
        $cte = 'WITH usages AS (' . self::USAGES . '), languages AS (' . self::LANGUAGES . ') ';
        $from = ' FROM content c LEFT JOIN (SELECT content_id,COUNT(*) AS use_count FROM usages GROUP BY content_id) u ON u.content_id = c.id WHERE ' . $where;
        $total = (int) $this->db->fetchOne($cte . 'SELECT COUNT(*)' . $from, $values, $types);
        $otherTotal = (int) $this->db->fetchOne(...$other);
        $order = match ($sort) {
            'name' => 'c.search_name', 'usage' => 'COALESCE(u.use_count,0)', default => 'c.updated_at'
        };
        $ids = array_values(array_map(strval(...), $this->db->fetchFirstColumn($cte . 'SELECT c.id' . $from . ' ORDER BY ' . $order . ' ' . strtoupper($direction) . ',c.id LIMIT ' . $size . ' OFFSET ' . (($page - 1) * $size), $values, $types)));

        return ['ids' => $ids, 'total' => $total, 'activeTotal' => $trash ? $otherTotal : $total, 'trashTotal' => $trash ? $total : $otherTotal, 'page' => $page, 'pages' => max(1, (int) ceil($total / $size))];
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
