<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Domain\Block;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

/** Captures the same per-language working data used by the snapshot-backed readers. */
final readonly class PublicationDrafts
{
    public function __construct(private Connection $db, private ContentModel $model, private Clock $clock, #[Autowire(service: 'app.content.public_blocks')] private PublicBlocks $projection)
    {
    }

    /** @return array<string, mixed> */
    public function page(string $id, bool $includeTrashed = false): array
    {
        $this->model->requireV4();

        if (!Uuid::isValid($id)) {
            throw new NotFoundHttpException();
        }
        $row = $this->db->fetchAssociative('SELECT * FROM page WHERE id = ?' . ($includeTrashed ? '' : ' AND trashed = FALSE'), [$id], [Types::STRING]);

        return false === $row ? throw new NotFoundHttpException() : $row;
    }

    /** @return array<string, array<string, mixed>> */
    public function translations(string $id): array
    {
        return array_column($this->db->fetchAllAssociative('SELECT * FROM page_translation WHERE page_id = ? ORDER BY locale', [$id]), null, 'locale');
    }

    /** @return list<array{contentId:string, zone:string, position:int}> */
    public function placements(string $id): array
    {
        return array_map(static fn (array $row): array => ['contentId' => (string) $row['content_id'], 'zone' => (string) $row['zone'], 'position' => (int) $row['position']], $this->db->fetchAllAssociative('SELECT pc.content_id, pc.zone, pc.position FROM page_content pc JOIN content c ON c.id = pc.content_id WHERE pc.page_id = ? AND c.trashed = FALSE ORDER BY pc.zone, pc.position', [$id]));
    }

    /** @param array<string,mixed> $page
     * @param array<string,mixed> $translation
     *
     * @return array<string,mixed> */
    public function fields(array $page, array $translation): array
    {
        return [
            'title'   => (string) $translation['title'],
            'excerpt' => (string) $translation['excerpt'],
            ...('' === $translation['eyebrow'] ? [] : ['eyebrow' => (string) $translation['eyebrow']]),
            ...('' === (string) $translation['teaser_caption'] ? [] : ['teaserCaption' => (string) $translation['teaser_caption']]),
            'seoTitle'        => (string) $translation['seo_title'],
            'metaDescription' => (string) $translation['meta_description'],
            'noindex'         => EditorReads::flag($translation['noindex']),
            'nofollow'        => EditorReads::flag($translation['nofollow']),
            'teaserMediaId'   => $page['teaser_media_id'],
            'publishedAt'     => EditorReads::date($page['published_at']),
        ];
    }

    /** @param list<string> $ids
     * @return array<string,list<array<string,mixed>>> */
    public function blockGroups(array $ids): array
    {
        if ([] === $ids) {
            return [];
        }$texts = $groups = [];

        foreach ($this->db->fetchAllAssociative('SELECT t.block_id,t.locale,t.fields FROM content_block_text t JOIN content_block b ON b.block_id = t.block_id WHERE b.content_id IN (?)', [$ids], [ArrayParameterType::STRING]) as $row) {
            $texts[(string) $row['block_id']][(string) $row['locale']] = json_decode((string) $row['fields'], true, 32, JSON_THROW_ON_ERROR);
        }

        foreach ($this->db->fetchAllAssociative('SELECT * FROM content_block WHERE content_id IN (?) ORDER BY content_id,position', [$ids], [ArrayParameterType::STRING]) as $row) {
            $groups[(string) $row['content_id']][] = ['id' => (string) $row['block_id'], 'type' => (string) $row['type'], 'version' => (int) $row['type_version'], 'shared' => json_decode((string) $row['shared'], true, 32, JSON_THROW_ON_ERROR), 'translations' => $texts[(string) $row['block_id']] ?? [], 'omittedIn' => json_decode((string) $row['omitted_in'], true, 16, JSON_THROW_ON_ERROR), 'visibleFrom' => EditorReads::date($row['visible_from']), 'visibleUntil' => EditorReads::date($row['visible_until'])];
        }

        return $groups;
    }

    /** @param list<array<string,mixed>> $blocks */
    public function hasContent(array $blocks, string $locale): bool
    {
        return $this->projection->hasContent(self::objects($blocks), $locale);
    }

    /** @param list<array<string,mixed>> $blocks
     * @return list<Block> */
    public static function objects(array $blocks): array
    {
        return array_map(static fn (array $row): Block => new Block($row['id'], $row['type'], $row['version'], $row['shared'], $row['translations'], $row['omittedIn'], isset($row['visibleFrom']) ? new \DateTimeImmutable($row['visibleFrom']) : null, isset($row['visibleUntil']) ? new \DateTimeImmutable($row['visibleUntil']) : null), $blocks);
    }

    public static function json(mixed $value): string
    {
        return json_encode(self::canonical($value), JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);
    }

    /** @param array<string,mixed> $fields
     * @param list<array<string,mixed>> $contents */
    public function pageSnapshot(string $id, string $locale, string $kind, array $fields, array $contents, ?string $actor): string
    {
        $snapshot = $this->snapshotId('page_snapshot', 'page_id', $id, $locale, $kind);
        $this->db->insert('page_snapshot', ['id' => $snapshot, 'page_id' => $id, 'locale' => $locale, 'kind' => $kind, 'fields' => self::json($fields), 'contents' => self::json($contents), 'teaser_media_id' => $fields['teaserMediaId'], 'digest' => hash('sha256', self::json([$fields, $contents])), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), 'created_by' => $actor], ['created_at' => Types::DATETIME_IMMUTABLE]);

        return $snapshot;
    }

    /** @param list<array<string,mixed>> $blocks */
    public function contentSnapshot(string $id, string $locale, string $kind, array $blocks, ?string $actor): string
    {
        $snapshot = $this->snapshotId('content_snapshot', 'content_id', $id, $locale, $kind);
        $json = self::json($blocks);
        $this->db->insert('content_snapshot', ['id' => $snapshot, 'content_id' => $id, 'locale' => $locale, 'kind' => $kind, 'blocks' => $json, 'title' => '', 'slug' => '', 'excerpt' => '', 'body_markdown' => '', 'noindex' => false, 'nofollow' => false, 'digest' => hash('sha256', $json), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC')), 'created_by' => $actor], ['noindex' => Types::BOOLEAN, 'nofollow' => Types::BOOLEAN, 'created_at' => Types::DATETIME_IMMUTABLE]);

        return $snapshot;
    }
    private function snapshotId(string $table, string $owner, string $id, string $locale, string $kind): string
    {
        if ('draft' === $kind) {
            $existing = $this->db->fetchOne('SELECT id FROM ' . $table . ' WHERE ' . $owner . ' = ? AND locale = ? AND kind = ?', [$id, $locale, $kind]);

            if (is_string($existing)) {
                $this->db->delete($table, ['id' => $existing]);

                return $existing;
            }
        }

        return Uuid::v7()->toRfc4122();
    }
    private static function canonical(mixed $value): mixed
    {
        if (!is_array($value)) {
            return $value;
        }

        if (!array_is_list($value)) {
            ksort($value);
        }

        return array_map(self::canonical(...), $value);
    }
}
