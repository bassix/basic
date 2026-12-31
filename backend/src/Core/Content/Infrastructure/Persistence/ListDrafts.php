<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Keep the existing draft snapshot digests current on saves so list reads never load bodies. */
final readonly class ListDrafts
{
    public function __construct(private Connection $db, private Clock $clock, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    public function page(string $id): void
    {
        $page = $this->db->fetchAssociative('SELECT * FROM page WHERE id = ?', [$id]);

        if (false === $page) {
            return;
        }
        $placements = array_map(static fn (array $row): array => ['contentId' => (string) $row['content_id'], 'zone' => (string) $row['zone'], 'position' => (int) $row['position']], $this->db->fetchAllAssociative('SELECT pc.* FROM page_content pc JOIN content c ON c.id = pc.content_id AND c.trashed = FALSE WHERE pc.page_id = ? ORDER BY pc.zone, pc.position', [$id]));

        foreach ($this->db->fetchAllAssociative('SELECT t.*, s.contents FROM page_translation t JOIN page_language_state l ON l.page_id = t.page_id AND l.locale = t.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id WHERE t.page_id = ?', ['published', $id]) as $row) {
            if (!$this->languages->allows((string) $row['locale'])) {
                continue;
            }
            $old = json_decode((string) $row['contents'], true, 16, JSON_THROW_ON_ERROR);
            $snapshots = array_column($old, 'snapshotId', 'contentId');
            $contents = array_map(static fn (array $placement): array => isset($snapshots[$placement['contentId']]) ? [...$placement, 'snapshotId' => $snapshots[$placement['contentId']]] : $placement, $placements);
            $fields = [
                'title'   => (string) $row['title'],
                'excerpt' => (string) $row['excerpt'],
                ...('' === $row['eyebrow'] ? [] : ['eyebrow' => (string) $row['eyebrow']]),
                ...('' === (string) $row['teaser_caption'] ? [] : ['teaserCaption' => (string) $row['teaser_caption']]),
                'seoTitle'        => (string) $row['seo_title'],
                'metaDescription' => (string) $row['meta_description'],
                'noindex'         => EditorReads::flag($row['noindex']),
                'nofollow'        => EditorReads::flag($row['nofollow']),
                'teaserMediaId'   => $page['teaser_media_id'],
                'publishedAt'     => EditorReads::date($page['published_at']),
            ];
            $snapshot = Uuid::v7()->toRfc4122();
            $snapshot = $this->store('page_snapshot', ['id' => $snapshot, 'page_id' => $id, 'locale' => $row['locale'], 'kind' => 'draft', 'fields' => PublicationDrafts::json($fields), 'contents' => PublicationDrafts::json($contents), 'teaser_media_id' => $page['teaser_media_id'], 'digest' => hash('sha256', PublicationDrafts::json([$fields, $contents])), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))], ['created_at' => Types::DATETIME_IMMUTABLE]);
            $this->db->update('page_language_state', ['draft_snapshot_id' => $snapshot], ['page_id' => $id, 'locale' => $row['locale']]);
        }
    }

    /** @param list<\App\Core\Content\Domain\Block> $blocks */
    public function content(string $id, array $blocks): void
    {
        foreach ($this->db->fetchFirstColumn('SELECT locale FROM content_language_state WHERE content_id = ? AND state = ?', [$id, 'published']) as $value) {
            $locale = (string) $value;

            if (!$this->languages->allows($locale)) {
                continue;
            }
            $rows = array_map(static function (\App\Core\Content\Domain\Block $block) use ($locale): array {
                $row = $block->toArray();
                $row['visibleFrom'] = EditorReads::date($row['visibleFrom']);
                $row['visibleUntil'] = EditorReads::date($row['visibleUntil']);
                $row['translations'] = isset($row['translations'][$locale]) ? [$locale => $row['translations'][$locale]] : [];

                return $row;
            }, $blocks);
            $json = PublicationDrafts::json($rows);
            $snapshot = Uuid::v7()->toRfc4122();
            $snapshot = $this->store('content_snapshot', ['id' => $snapshot, 'content_id' => $id, 'locale' => $locale, 'kind' => 'draft', 'blocks' => $json, 'title' => '', 'slug' => '', 'excerpt' => '', 'body_markdown' => '', 'noindex' => false, 'nofollow' => false, 'digest' => hash('sha256', $json), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))], ['noindex' => Types::BOOLEAN, 'nofollow' => Types::BOOLEAN, 'created_at' => Types::DATETIME_IMMUTABLE]);
            $this->db->update('content_language_state', ['draft_snapshot_id' => $snapshot], ['content_id' => $id, 'locale' => $locale]);
        }
    }

    /** @param array<string,mixed> $values
     * @param array<string,string> $types */
    private function store(string $table, array $values, array $types): string
    {
        $owner = 'page_snapshot' === $table ? 'page_id' : 'content_id';
        $existing = $this->db->fetchOne('SELECT id FROM ' . $table . ' WHERE ' . $owner . ' = ? AND locale = ? AND kind = ?', [$values[$owner], $values['locale'], 'draft']);

        if (is_string($existing)) {
            unset($values['id']);
            $this->db->update($table, $values, ['id' => $existing], $types);

            return $existing;
        }
        $this->db->insert($table, $values, $types);

        return (string) $values['id'];
    }

}
