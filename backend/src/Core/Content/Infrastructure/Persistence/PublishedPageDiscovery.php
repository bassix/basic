<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PostDiscovery;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Site\Application\PageDiscovery;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;

/** The complete sitemap is an intentional full discovery; only current published/indexable languages enter it. */
#[AsDecorator(PageDiscovery::class)]
final readonly class PublishedPageDiscovery implements PageDiscovery, PostDiscovery
{
    public function __construct(#[AutowireDecorated] private PageDiscovery $inner, private ContentModel $model, private Connection $db, private Clock $clock, private SiteLanguages $languages, private PublishedTypes $types, private PublishedPosts $posts, private SiteBrandReader $site, private \App\Core\Content\Application\HomeAddresses $homes, #[Autowire('%app.listing_tag_indexable_posts%')] private int $indexableTagPosts)
    {
    }
    public function siteName(): ?string
    {
        return ($this->site)()?->siteName;
    }
    public function sitemap(): array
    {
        if ('v4' !== $this->model->value) {
            return $this->inner->sitemap();
        }$now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $paths = $listingPaths = [];
        $addresses = [];

        foreach ($this->db->fetchAllAssociative('SELECT p.id,p.type,r.locale,r.path,s.fields FROM page p JOIN page_path r ON r.page_id = p.id AND r.current = ? JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE p.trashed = ? AND ' . $this->types->sql() . ' AND (p.type <> \'post\' OR p.published_at <= ?) AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?) ORDER BY p.id,r.locale', [true, 'published', false, $now, $now, $now], [Types::BOOLEAN, Types::STRING, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]) as $row) {
            $fields = json_decode((string) $row['fields'], true, 16, JSON_THROW_ON_ERROR);

            $href = '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path']);
            $addresses[$href] = true;

            if (!$this->languages->allows((string) $row['locale']) || true === ($fields['noindex'] ?? false)) {
                continue;
            }$paths[(string) $row['id']][(string) $row['locale']] = $href;

            if ('listing' === $row['type']) {
                $listingPaths[(string) $row['id']][(string) $row['locale']] = $href;
            }
        }

        foreach ($this->db->fetchAllAssociative('SELECT e.id,e.address,r.locale,r.path FROM navigation_entry e JOIN tree_node n ON n.id = e.id JOIN page_path r ON r.entry_id = e.id AND r.current = ? WHERE e.target_type = ? AND ' . PublishedGroups::hasChild($this->types) . ' ORDER BY e.id,r.locale', [true, 'group', 'published', true, false, $now, $now, $now], [Types::BOOLEAN, Types::STRING, Types::STRING, Types::BOOLEAN, Types::BOOLEAN, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]) as $row) {
            $addresses['/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path'])] = true;
            $address = json_decode((string) $row['address'], true, 8, JSON_THROW_ON_ERROR);

            if (!$this->languages->allows((string) $row['locale']) || 'overview' !== ($address['mode'] ?? null)) {
                continue;
            }$paths[(string) $row['id']][(string) $row['locale']] = '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path']);
        }

        foreach ($this->homes->resolve() ?? [] as $locale => $owner) {
            if ('builtin' === $owner) {
                $paths['builtin:home'][$locale] = '/' . $locale;
            }
        }

        foreach ($this->posts->listingTopics($listingPaths) as $topic) {
            if ('tag' !== $topic['kind'] || $topic['count'] < $this->indexableTagPosts) {
                continue;
            }
            $locale = (string) $topic['locale'];
            $href = $listingPaths[$topic['listingId']][$locale] . '/tag/' . $topic['path'];

            if (!isset($addresses[$href])) {
                $paths['tag:' . $topic['listingId'] . ':' . $topic['id']][$locale] = $href;
            }
        }
        $result = [];

        foreach ($paths as $locales) {
            $alternates = [];

            foreach ($locales as $locale => $path) {
                $alternates[] = ['locale' => $locale, 'path' => $path];
            }

            foreach ($locales as $locale => $path) {
                $result[] = ['path' => $path, 'locale' => $locale, 'alternates' => $alternates];
            }
        }

        return $result;
    }
    public function tagPaths(): array
    {
        return $this->inner->tagPaths();
    }
    public function tagPosts(array $posts, string $locale): array
    {
        return $this->inner->tagPosts($posts, $locale);
    }
    public function feed(string $locale, ?string $listing = null): array
    {
        if ('v4' !== $this->model->value) {
            return $this->inner->feed($locale, $listing);
        }
        $href = '/api/feed?locale=' . rawurlencode($locale);
        $redirect = [];

        if (null !== $listing) {
            $claim = $this->db->fetchAssociative(
                'SELECT r.page_id,r.current,c.path FROM page_path r JOIN page_path c ON c.page_id = r.page_id
                 AND c.locale = r.locale AND c.current = TRUE JOIN page p ON p.id = c.page_id AND p.type = ?
                 WHERE r.locale = ? AND ((r.path_key = ? AND r.path = ?) OR (r.current = TRUE AND r.page_id = ?))
                 ORDER BY CASE WHEN r.path = ? THEN 0 ELSE 1 END',
                ['listing', $locale, hash('sha256', $listing), $listing, $listing, $listing],
                array_fill(0, 6, Types::STRING),
            );

            if (false === $claim) {
                throw new \Symfony\Component\HttpKernel\Exception\NotFoundHttpException();
            }
            $listing = (string) $claim['page_id'];
            $href = '/' . $locale . '/' . $claim['path'] . '/feed.xml';

            if (!EditorReads::flag($claim['current'])) {
                $redirect = ['redirectPath' => $href];
            }
        }
        // The ordinary listing read checks publication, dates, trash and the module before returning any path.
        $items = $this->posts->posts($locale, listing: $listing, listingIdOnly: true)['items'];
        $updated = array_column($items, 'updatedAt');

        return [...$redirect, 'locale' => $locale, 'href' => $href, 'category' => null, 'updatedAt' => ([] === $updated ? '1970-01-01T00:00:00+00:00' : max($updated)), 'items' => array_map(static fn (array $row): array => ['id' => $row['id'], 'url' => $row['path'], 'title' => $row['title'], 'summary' => $row['excerpt'], 'publishedAt' => $row['publishedAt'], 'updatedAt' => $row['updatedAt']], $items)];
    }
}
