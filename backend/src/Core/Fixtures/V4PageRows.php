<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Content\Infrastructure\Persistence\EditorReads;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Reconstitutes an existing page without dropping fields on loader updates. */
final readonly class V4PageRows
{
    public const string NOTICE_ROWS = 'SELECT n.id,e.labels,t.locale,t.title FROM tree_node n JOIN navigation_entry e ON e.id = n.id '
        . 'LEFT JOIN page p ON p.node_id = n.id LEFT JOIN page_translation t ON t.page_id = p.id ';

    public function __construct(private Connection $db)
    {
    }

    /** Operator notices must also identify drafts whose menu labels are inherited.
     * @param list<array<string,mixed>> $rows Entries in tree and locale order
     *
     * @return array<string,array<string,string>> */
    public static function noticeLabels(array $rows): array
    {
        $labels = [];

        foreach ($rows as $row) {
            $id = (string) $row['id'];
            $labels[$id] ??= json_decode((string) $row['labels'], true, 4, \JSON_THROW_ON_ERROR);

            if (null !== $row['locale']) {
                $labels[$id][$row['locale']] ??= $row['title'];
            }
        }

        return $labels;
    }

    /** @param array<string,mixed> $row */
    public function read(array $row): Page
    {
        $id = (string) $row['id'];
        $texts = [];

        foreach ($this->db->fetchAllAssociative('SELECT * FROM page_translation WHERE page_id = ? ORDER BY locale', [$id], [Types::STRING]) as $text) {
            $texts[] = new PageTranslation(
                (string) $text['locale'],
                (string) $text['title'],
                (string) $text['slug'],
                EditorReads::flag($text['slug_automatic']),
                (string) $text['excerpt'],
                (string) $text['seo_title'],
                (string) $text['meta_description'],
                EditorReads::flag($text['noindex']),
                EditorReads::flag($text['nofollow']),
                (string) $text['eyebrow'],
                (string) $text['teaser_caption'],
            );
        }

        if ([] === $texts) {
            throw new \LogicException('An existing page requires text.');
        }
        $placements = array_map(static fn (array $placement): PageContent => new PageContent((string) $placement['content_id'], (string) $placement['zone'], (int) $placement['position']), $this->db->fetchAllAssociative('SELECT content_id,zone,position FROM page_content WHERE page_id = ? ORDER BY zone,position', [$id], [Types::STRING]));

        return new Page($id, (string) $row['node_id'], $texts, $placements, (int) $row['version'], type: (string) $row['type'], trashed: EditorReads::flag($row['trashed']), visibleFrom: self::date($row['visible_from']), visibleUntil: self::date($row['visible_until']), teaserMediaId: $row['teaser_media_id'], publishedAt: self::date($row['published_at']), access: (string) $row['access'], accessGroups: json_decode((string) $row['access_groups'], true, 8, \JSON_THROW_ON_ERROR), listingType: $row['listing_type'], members: json_decode((string) $row['members'], true, 8, \JSON_THROW_ON_ERROR), includeSubListings: EditorReads::flag($row['include_sub_listings']));
    }

    public static function date(mixed $value): ?\DateTimeImmutable
    {
        return \is_string($value) ? new \DateTimeImmutable($value, new \DateTimeZone('UTC')) : null;
    }
}
