<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentModel;
use App\Core\Media\Application\PublicMediaUses;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\ShareImages;
use App\Core\Site\Application\ShareImageSetting;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** V4 pages remain public even in installations without Blog. */
#[AsDecorator(PublicMediaUses::class)]
final readonly class PublishedPageImages implements PublicMediaUses
{
    public function __construct(
        #[AutowireDecorated]
        private PublicMediaUses $legacy,
        private ContentModel $model,
        private Connection $db,
        private SiteLanguages $languages,
        private ModuleGate $gate,
        private ShareImageSetting $setting,
        private ShareImages $images,
        #[Autowire(service: 'app.content.public_blocks')]
        private PublicBlocks $blocks,
    ) {
    }

    public function revision(): string
    {
        if ('v3' === $this->model->value) {
            return $this->legacy->revision();
        }
        $revision = hash_file('sha256', __FILE__);

        return false === $revision ? throw new \RuntimeException('Page image parser unavailable.') : hash('sha256', $revision . $this->legacy->revision());
    }

    public function at(\DateTimeImmutable $time): array
    {
        if ('v3' === $this->model->value) {
            return $this->legacy->at($time);
        }
        $blog = $this->gate->isActive(ModuleRegistry::BLOG);
        $types = $blog ? ['page', 'post', 'listing'] : ['page'];
        $sql = <<<'SQL'
            SELECT p.id,p.type,p.version,p.visible_from,p.published_at,l.locale,l.published_at AS released_at,
                   s.fields,s.digest,c.id AS content_id,b.blocks,b.digest AS block_digest
            FROM page p
            JOIN page_language_state l ON l.page_id = p.id AND l.state = 'published'
            JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state
            JOIN page_path r ON r.page_id = p.id AND r.locale = l.locale AND r.current = TRUE
            LEFT JOIN page_public_content pc ON pc.page_id = p.id AND pc.locale = l.locale
            LEFT JOIN content c ON c.id = pc.content_id AND c.trashed = FALSE AND c.access = 'everyone'
            LEFT JOIN content_language_state cl ON cl.content_id = c.id AND cl.locale = l.locale AND cl.state = 'published'
            LEFT JOIN content_snapshot b ON b.id = cl.published_snapshot_id AND b.content_id = c.id AND b.locale = cl.locale AND b.kind = cl.state
            WHERE p.trashed = FALSE AND p.access = 'everyone' AND p.type IN (?) AND l.locale IN (?)
              AND (p.visible_until IS NULL OR p.visible_until > ?)
              AND (p.type <> 'post' OR p.published_at IS NOT NULL)
            ORDER BY p.id,l.locale,c.id
            SQL;
        $rows = $this->db->iterateAssociative(
            $sql,
            [$types, $this->languages->enabled(), $time->setTimezone(new \DateTimeZone('UTC'))],
            [ArrayParameterType::STRING, ArrayParameterType::STRING, Types::DATETIME_IMMUTABLE]
        );
        $uses = $defaults = [];
        $last = null;

        foreach ($rows as $row) {
            $locale = (string) $row['locale'];
            $id = (string) $row['id'];
            $scheduled = null !== $row['visible_from'] && new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')) > $time;
            $scheduled = $scheduled || ('post' === $row['type'] && new \DateTimeImmutable((string) $row['published_at'], new \DateTimeZone('UTC')) > $time);
            $common = [
                'source' => (string) $row['type'], 'sourceId' => $id, 'sourceVersion' => (int) $row['version'],
                'locale' => $locale, 'publishedAt' => EditorReads::date($row['released_at']) ?? '',
                'state'  => $scheduled ? 'scheduled' : 'current', 'bodyDigest' => (string) $row['digest'],
            ];

            if ($last !== [$id, $locale]) {
                $last = [$id, $locale];
                $fields = PublishedPageFields::read((string) $row['fields']);
                $teaser = $fields['teaserMediaId'];

                if (null !== $teaser) {
                    $uses[] = ['assetId' => $teaser, 'placement' => 'teaser'] + $common;
                } elseif (!$fields['noindex']) {
                    $defaults[$locale] ??= $this->defaultImage($locale);

                    if (false !== $defaults[$locale]) {
                        $uses[] = ['assetId' => $defaults[$locale], 'placement' => 'share'] + $common;
                    }
                }
            }

            if (null === $row['blocks']) {
                continue;
            }
            $common['bodyDigest'] = hash('sha256', $common['bodyDigest'] . $row['content_id'] . $row['block_digest']);
            $stored = json_decode((string) $row['blocks'], true, 32, \JSON_THROW_ON_ERROR);

            foreach (PublicationDrafts::objects($stored) as $block) {
                if (null !== $block->visibleUntil && $block->visibleUntil <= $time) {
                    continue;
                }
                $future = null !== $block->visibleFrom && $block->visibleFrom > $time;

                foreach ($this->blocks->mediaIdsOf([$block], $locale) as $asset) {
                    $uses[] = ['assetId' => $asset, 'placement' => 'block', 'state' => $future ? 'scheduled' : $common['state']] + $common;
                }
            }
        }

        return $uses;
    }

    private function defaultImage(string $locale): string|false
    {
        $key = $this->setting->key();

        // A stale setting must never authorize the release of a replacement file.
        if (null === $key || !$this->images->usable($key, $locale)) {
            return false;
        }
        $id = $this->db->fetchOne('SELECT id FROM media_asset WHERE asset_key = ? AND released_profile IS NOT NULL AND trashed = FALSE', [$key], [Types::STRING]);

        return is_string($id) ? $id : false;
    }
}
