<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentReader;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PublishedPage;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class DbalPageReader implements PageReader
{
    /** @param list<string> $locales */
    public function __construct(private Connection $db, private ContentReader $content, private ContentModel $model, private Clock $clock, #[Autowire('%app.locales%')] private array $locales, private MediaReferences $media, private PublishedGroups $groups, private PublishedTypes $types, private PublishedPosts $posts, #[Autowire('%app.listing_tag_indexable_posts%')] private int $indexableTagPosts)
    {
    }

    public function byPath(string $locale, string $path, int $number = 1): ?PublishedPage
    {
        if ('v4' !== $this->model->value || !\in_array($locale, $this->locales, true) || \strlen($path) > 16384 || ('' !== $path && 1 !== preg_match('~^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*$~D', $path))) {
            return null;
        }
        $requestedPath = $path;
        $row = $this->record($locale, $path);

        if (false !== $row && EditorReads::flag($row['trashed'])) {
            // The publication join and module predicate exclude drafts and disabled types.
            if ('' !== $path && in_array($row['type'], ['page', 'post'], true) && $this->visible($row)) {
                throw new \Symfony\Component\HttpKernel\Exception\GoneHttpException(headers: ['Cache-Control' => 'no-store']);
            }

            return null;
        }
        $archive = null;

        if (false !== $row && !EditorReads::flag($row['current'])) {
            return $this->former($locale, $path);
        }
        $category = $tag = null;

        if (false === $row && 1 === preg_match('~^(.+)/(category|tag)/(.+)$~D', $path, $match)) {
            $path = $match[1];

            $archive = ['kind' => $match[2], 'path' => $match[3]];
            $row = $this->record($locale, $path);

            if (false !== $row && EditorReads::flag($row['trashed'])) {
                return null;
            }

            if ('tag' === $match[2]) {
                $tag = $match[3];
            } else {
                $category = $match[3];
            }
        }

        if (false !== $row && null !== $archive && !EditorReads::flag($row['current'])) {
            $listing = $this->former($locale, $path);

            if (null === $listing?->redirectTo) {
                return null;
            }
            $target = substr($listing->redirectTo, strlen('/' . $locale));
            $current = $this->byPath($locale, ltrim($target . '/' . $archive['kind'] . '/' . $archive['path'], '/'), $number);

            return $current instanceof PublishedPage ? new PublishedPage($current->id, $current->type, $locale, $requestedPath, '/' . $locale . '/' . $requestedPath, '', '', $current->seo, [], [], redirectTo: $current->redirectTo ?? $current->href) : null;
        }

        if (false === $row) {
            return null !== $archive ? null : $this->groups->byPath($locale, $path, $number);
        }

        if ((null !== $archive && 'listing' !== $row['type']) || !$this->visible($row)) {
            return null;
        }

        $fields = PublishedPageFields::read((string) $row['fields']);

        /** @var list<array{contentId: string, zone: string, position: int}> $placements */
        $placements = json_decode((string) $row['contents'], true, 16, \JSON_THROW_ON_ERROR);
        $id = (string) $row['id'];
        $href = '/' . $locale . ('' === $requestedPath ? '' : '/' . $requestedPath);
        $alternates = [];

        foreach ($this->db->fetchAllAssociative('SELECT r.locale, r.path FROM page_path r JOIN page_language_state l ON l.page_id = r.page_id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = l.page_id AND s.locale = l.locale AND s.kind = l.state WHERE r.page_id = ? AND r.current = ? ORDER BY r.locale', ['published', $id, true], [Types::STRING, Types::STRING, Types::BOOLEAN]) as $alternate) {
            if (\in_array($alternate['locale'], $this->locales, true)) {
                $alternates[] = ['locale' => $alternate['locale'], 'path' => '/' . $alternate['locale'] . ('' === $alternate['path'] ? '' : '/' . $alternate['path'])];
            }
        }

        $listing = 'listing' === $row['type'] ? $this->posts->posts($locale, $number, $id, $category, $tag, null === $archive ? [$locale] : array_column($alternates, 'locale')) : null;
        $topics = $listing['topics'] ?? [];
        $archive = $listing['archive'] ?? null;
        $redirect = null;
        $archiveLanguages = [];

        if (null !== $archive) {
            $translated = [];

            foreach ($alternates as $alternate) {
                foreach ($archive['translations'] as $term) {
                    if ($term['locale'] === $alternate['locale'] && $term['id'] === $archive['id']) {
                        $link = ['locale' => $alternate['locale'], 'path' => $alternate['path'] . '/' . $term['kind'] . '/' . $term['path']];
                        $archiveLanguages[] = $link;

                        if ('tag' !== $archive['kind'] || $term['count'] >= $this->indexableTagPosts) {
                            $translated[] = $link;
                        }

                        break;
                    }
                }
            }
            $alternates = $translated;

            if (isset($archive['redirectPath'])) {
                $redirect = '/' . $locale . '/' . $path . '/' . $archive['kind'] . '/' . $archive['redirectPath'];
            }
        }

        if (null !== $archive) {
            $fields['title'] = (string) $archive['name'];
            $fields['seoTitle'] = $fields['title'];
        }
        $smallTag = null !== $archive && 'tag' === $archive['kind'] && $archive['count'] < $this->indexableTagPosts;

        if ($smallTag) {
            $fields['noindex'] = true;
            $alternates = [];
        }
        $canonical = $smallTag ? null : $href . (null !== $listing && $number > 1 ? '?page=' . $number : '');
        $listingPath = 'post' === $row['type'] ? $this->posts->listingForPost($id, $locale) : null;
        $terms = 'post' === $row['type'] ? ($this->posts->forPosts([$id], $locale, $listingPath)[$id] ?? []) : [];
        $breadcrumb = $terms['category'][0]['breadcrumb'] ?? [];

        foreach ($terms['category'] ?? [] as $index => $category) {
            unset($terms['category'][$index]['breadcrumb']);
        }
        $context = $this->groups->pageContext((string) $row['node_id'], $locale, 'page' === $row['type'] ? ['tree_key' => (string) $row['tree_key'], 'lft' => (int) $row['lft'], 'rgt' => (int) $row['rgt']] : null);
        $breadcrumbs = $context['breadcrumbs'];

        foreach ($archive['steps'] ?? [] as $step) {
            $breadcrumbs[] = ['name' => $step['name'], 'path' => '/' . $locale . '/' . $path . '/category/' . $step['path']];
        }
        $childRows = $context['children'];
        $images = $this->media->publicImages(array_values(array_unique(array_filter([$fields['teaserMediaId'] ?? null, ...array_column($childRows, 'teaser_media_id')], is_string(...)))), $locale);
        $children = 'page' === $row['type'] ? $this->groups->cards($childRows, $locale, $images) : ($listing['items'] ?? []);

        return new PublishedPage(
            $id,
            (string) $row['type'],
            $locale,
            $requestedPath,
            $href,
            $fields['title'],
            $fields['excerpt'],
            [
                'title'       => $fields['seoTitle'],
                'description' => $fields['metaDescription'],
                ...(\is_string($fields['teaserMediaId'] ?? null) && !isset($images[$fields['teaserMediaId']]) ? ['hasHeadImage' => true] : []),
                'noindex'       => $fields['noindex'],
                'nofollow'      => $fields['nofollow'],
                'canonicalPath' => $canonical,
                'alternates'    => $alternates,
                ...(null === $listing ? [] : [
                    'previousPath' => $number > 1 ? $href . ($number > 2 ? '?page=' . ($number - 1) : '') : null,
                    'nextPath'     => $number < $listing['pages'] ? $href . '?page=' . ($number + 1) : null,
                ]),
            ],
            $breadcrumbs,
            $this->content->ordered($placements, $locale),
            teaserMedia: $images[$fields['teaserMediaId'] ?? ''] ?? null,
            publishedAt: 'post' === $row['type'] ? EditorReads::date($row['published_at']) : null,
            tags: $terms['tag'] ?? [],
            children: $children,
            redirectTo: $redirect,
            total: $listing['total'] ?? null,
            page: $listing['page'] ?? null,
            pages: $listing['pages'] ?? null,
            categories: $terms['category'] ?? [],
            topics: array_values(array_filter($topics, static fn (array $term): bool => $term['locale'] === $locale)),
            listingPath: $listingPath,
            tag: null === $archive ? null : ['alternates' => $archiveLanguages],
            eyebrow: (string) ($fields['eyebrow'] ?? ''),
            breadcrumb: $breadcrumb,
            teaserCaption: 'post' === $row['type'] && isset($images[$fields['teaserMediaId'] ?? '']) ? $fields['teaserCaption'] : '',
        );
    }

    public function published(string $pageId, string $locale): ?PublishedPage
    {
        $path = $this->db->fetchOne('SELECT r.path FROM page_path r JOIN page p ON p.id = r.page_id WHERE r.page_id = ? AND r.locale = ? AND r.current = ? AND p.trashed = FALSE', [$pageId, $locale, true], [Types::STRING, Types::STRING, Types::BOOLEAN]);

        return false === $path ? null : $this->byPath($locale, (string) $path);
    }

    public function contents(string $pageId, string $locale): array
    {
        return $this->published($pageId, $locale)->contents ?? [];
    }

    /** @return array<string,mixed>|false */
    private function record(string $locale, string $path): array|false
    {
        return $this->db->fetchAssociative('SELECT p.id, p.trashed, p.node_id, n.tree_key, n.lft, n.rgt, p.type, p.published_at, p.visible_from, p.visible_until, r.path, r.current, s.fields, s.contents FROM page_path r JOIN page p ON p.id = r.page_id JOIN tree_node n ON n.id = p.node_id JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE r.locale = ? AND r.path_key = ? AND r.path = ? AND l.state = ? AND ' . $this->types->sql(), [$locale, hash('sha256', $path), $path, 'published'], [Types::STRING, Types::STRING, Types::STRING, Types::STRING]);
    }

    /** A miss plus one indexed read returns only a redirect allowlist, never a body. */
    private function former(string $locale, string $path): ?PublishedPage
    {
        $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
        $row = $this->db->fetchAssociative('SELECT p.id,p.type,c.path FROM page_path r JOIN page p ON p.id = r.page_id JOIN page_path c ON c.page_id = p.id AND c.locale = r.locale AND c.current = TRUE JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE r.locale = ? AND r.path_key = ? AND r.path = ? AND r.current = FALSE AND p.trashed = FALSE AND ' . $this->types->sql() . ' AND (p.type <> \'post\' OR p.published_at <= ?) AND (p.visible_from IS NULL OR p.visible_from <= ?) AND (p.visible_until IS NULL OR p.visible_until > ?)', ['published', $locale, hash('sha256', $path), $path, $now, $now, $now], [Types::STRING, Types::STRING, Types::STRING, Types::STRING, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE]);

        if (false === $row) {
            return null;
        }
        $target = '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']);

        return new PublishedPage((string) $row['id'], (string) $row['type'], $locale, $path, '/' . $locale . '/' . $path, '', '', ['title' => '', 'description' => '', 'noindex' => true, 'nofollow' => true, 'canonicalPath' => $target, 'alternates' => []], [], [], redirectTo: $target);
    }

    /** @param array<string, mixed> $row */
    private function visible(array $row): bool
    {
        if ('post' === $row['type'] && (null === $row['published_at'] || new \DateTimeImmutable((string) $row['published_at'], new \DateTimeZone('UTC')) > $this->clock->now())) {
            return false;
        }

        $now = $this->clock->now();

        return (null === $row['visible_from'] || new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')) <= $now) && (null === $row['visible_until'] || new \DateTimeImmutable((string) $row['visible_until'], new \DateTimeZone('UTC')) > $now);
    }
}
