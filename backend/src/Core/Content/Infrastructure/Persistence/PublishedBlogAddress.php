<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\BlogAddress;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** One read over the few listings of a site. PublishedTypes hides them while Blog is off. */
#[AsDecorator(BlogAddress::class)]
final readonly class PublishedBlogAddress implements BlogAddress
{
    public function __construct(
        #[AutowireDecorated]
        private BlogAddress $inner,
        private Connection $db,
        private ContentModel $model,
        private Clock $clock,
        private PublishedTypes $types,
        private SiteLanguages $languages,
    ) {
    }

    public function paths(): array
    {
        if ('v4' !== $this->model->value) {
            return $this->inner->paths();
        }
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $rows = $this->db->fetchAllAssociative(
            'SELECT r.locale,r.path FROM page p'
            . ' JOIN page_path r ON r.page_id = p.id AND r.current = TRUE'
            . " JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = 'published'"
            . ' JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state'
            . ' JOIN tree_node n ON n.id = p.node_id'
            . ' LEFT JOIN tree_root t ON t.tree_key = n.tree_key'
            . " WHERE p.type = 'listing' AND p.listing_type = 'blog' AND p.trashed = FALSE AND " . $this->types->sql()
            . ' AND (p.visible_from IS NULL OR p.visible_from <= ?)'
            . ' AND (p.visible_until IS NULL OR p.visible_until > ?)'
            . ' ORDER BY CASE WHEN t.sort_order IS NULL THEN 1 ELSE 0 END,t.sort_order,n.tree_key,n.lft',
            [$now, $now],
            [Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE],
        );
        $addresses = [];

        foreach ($rows as $row) {
            $locale = (string) $row['locale'];

            if ($this->languages->allows($locale)) {
                $addresses[$locale] ??= '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']);
            }
        }

        return $addresses;
    }
}
