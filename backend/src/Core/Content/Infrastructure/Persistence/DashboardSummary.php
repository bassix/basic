<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentDashboard;
use App\Core\Content\Application\ContentModel;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** The dashboard counts page records, not placements or translations. */
final readonly class DashboardSummary implements ContentDashboard
{
    public function __construct(private Connection $db, private PublishedTypes $types, private ContentModel $model, private Clock $clock, private EditorReads $editor)
    {
    }

    /** Bind the same UTC instant for visibility start, post publication and visibility end. */
    public static function pageStatesSql(PublishedTypes $types): string
    {
        return "SELECT p.id,CASE WHEN p.type = 'post' THEN 'post' ELSE 'page' END AS kind,CASE WHEN MAX(CASE l.state WHEN 'published' THEN 2 WHEN 'scheduled' THEN 1 ELSE 0 END) = 0 THEN 'draft' WHEN MAX(CASE l.state WHEN 'published' THEN 2 WHEN 'scheduled' THEN 1 ELSE 0 END) = 1 OR p.visible_from > ? OR (p.type = 'post' AND p.published_at > ?) THEN 'scheduled' WHEN p.visible_until <= ? THEN 'expired' ELSE 'published' END AS state FROM page p LEFT JOIN page_language_state l ON l.page_id = p.id WHERE p.trashed = FALSE AND " . $types->sql() . ' GROUP BY p.id,p.type,p.visible_from,p.published_at,p.visible_until';
    }

    public function read(): ?array
    {
        if ('v4' !== $this->model->value) {
            return null;
        }
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $locales = $this->editor->usageLocales();
        [$preferred, $fallback] = array_pad($locales, 2, $locales[0]);
        // Listings are pages in the Pages list. Structural groups have no page/content record.
        $states = 'WITH states AS (' . self::pageStatesSql($this->types) . ') ';
        $counts = ['page' => ['published' => 0, 'draft' => 0, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0], 'post' => ['published' => 0, 'draft' => 0, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0]];

        // Reuse exactly the Contents list's definition, including published-only placements.
        $countsSql = $states . "SELECT kind,state,COUNT(*) AS total FROM states GROUP BY kind,state UNION ALL SELECT 'page' AS kind,'notPlaced' AS state,COUNT(*) AS total FROM content c LEFT JOIN (" . ContentListRead::USAGES . ') u ON u.content_id = c.id WHERE c.trashed = FALSE AND u.content_id IS NULL';

        foreach ($this->db->fetchAllAssociative($countsSql, [$now, $now, $now], [Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]) as $row) {
            $counts[(string) $row['kind']][(string) $row['state']] = (int) $row['total'];
        }
        $recent = [];

        foreach ($this->db->fetchAllAssociative($states . ', titles AS (SELECT page_id,title,ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY CASE WHEN locale = ? THEN 0 WHEN locale = ? THEN 1 ELSE 2 END,locale) AS title_rank FROM page_translation) SELECT p.id,s.kind,t.title,s.state,p.updated_at,p.visible_from,p.visible_until FROM states s JOIN page p ON p.id = s.id LEFT JOIN titles t ON t.page_id = p.id AND t.title_rank = 1 ORDER BY p.updated_at DESC,p.id LIMIT 5', [$now, $now, $now, $preferred, $fallback], [Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::STRING, Types::STRING]) as $row) {
            $recent[] = ['id' => (string) $row['id'], 'kind' => (string) $row['kind'], 'title' => (string) ($row['title'] ?? ''), 'publicationState' => (string) $row['state'], 'changedAt' => EditorReads::date($row['updated_at']), 'visibleFrom' => EditorReads::date($row['visible_from']), 'visibleUntil' => EditorReads::date($row['visible_until'])];
        }

        return ['pages' => $counts['page'], 'posts' => $counts['post'], 'truncated' => false, 'recent' => $recent];
    }
}
