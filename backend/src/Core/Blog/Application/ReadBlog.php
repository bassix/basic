<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\Blocks\BlockAdminView;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Domain\ContentContacts;
use Symfony\Component\HttpKernel\Exception\GoneHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** Public projections deliberately omit Markdown sources, drafts and administrative fields. */
final readonly class ReadBlog
{
    public function __construct(private BlogRepository $blog, private Clock $clock, private BlogBody $markdown, private MediaReferences $media, private ReadTaxonomy $taxonomy, private PublicLanguages $public, private string $publicBaseUrl = '', private SiteLanguages $languages = new SiteLanguages(), private ?BlockAdminView $blocks = null, private ?ReadLanguageStates $states = null, private ?PublicPostAddresses $addresses = null)
    {
    }

    /** @return array<string, mixed> */
    public function page(string $locale, int $page = 1, ?string $category = null, bool $admin = false, ?string $tag = null, ?string $status = null, ?string $language = null, string $search = ''): array
    {
        $this->locale($locale, $admin);

        try {
            BlogContent::text($search, 200, false);
        } catch (\InvalidArgumentException) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $search = mb_strtolower(ComposedText::of(trim($search)), 'UTF-8');

        if ($page < 1 || $page > 100000 || (null !== $status && !\in_array($status, ['draft', 'scheduled', 'published', 'expired', 'trash'], true)) || (!$admin && (null !== $status || null !== $language))) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (null !== $language) {
            $this->locale($language);
        }
        $categoryIds = null === $category ? null : $this->taxonomy->selectionIds('categories', $locale, $category, $admin);
        $tagId = null === $tag ? null : $this->taxonomy->selectionIds('tags', $locale, $tag, $admin)[0];
        $now = $this->clock->now();
        $result = $this->blog->search(new PostQuery($admin ? null : $now, $admin ? $language : $locale, $categoryIds, $tagId, $status, $now, ($page - 1) * 10, search: $search, excludeIds: $admin ? null : $this->public->hiddenIn($locale)));
        // A language that is not public (R-32-34) never lists, whatever the post-level status says.
        $posts = $admin ? $result['items'] : array_values(array_filter($result['items'], fn (Post $p): bool => $this->public->view($p, $locale) instanceof PublicView));
        $teasers = $admin ? [] : $this->media->publicImages(array_values(array_filter(array_map(static fn (Post $p): ?string => $p->teaserMediaId, $posts), static fn (?string $id): bool => null !== $id)), $locale);
        $categoryPaths = $admin ? [] : $this->taxonomy->pathsForLocale($locale);
        $tagPaths = $admin ? [] : $this->taxonomy->pathsForLocale($locale, 'tags');
        $items = array_map(fn (Post $p): array => $admin ? $this->admin('posts', $p->id) : $this->publicPost($p, $locale, false, $teasers, $categoryPaths, $tagPaths), $posts);

        return ['items' => $items, 'total' => $result['total'], 'page' => $page, 'pages' => (int) ceil($result['total'] / 10)];
    }

    /** @return array<string, mixed> */
    public function detail(string $locale, string $slug): array
    {
        $this->locale($locale, false);
        $post = $this->public->contentBySlug($locale, $slug);
        $view = $post instanceof Post ? $this->public->view($post, $locale) : null;

        if (!$post instanceof Post || 'post' !== $post->kind || !$view instanceof PublicView) {
            if (true === $this->addresses?->gone($locale, $slug)) {
                throw new GoneHttpException(headers: ['Cache-Control' => 'no-store']);
            }
            $previous = $this->addresses?->owner($locale, $slug);
            $destination = $previous instanceof Post ? $this->public->view($previous, $locale) : null;

            if ('post' === $previous?->kind && $destination instanceof PublicView) {
                throw new HttpException(301, headers: ['Location' => '/api/blog/posts/' . $locale . '/' . $destination->translation->slug, 'Cache-Control' => 'no-cache']);
            }

            throw new NotFoundHttpException();
        }

        return $this->publicPost($post, $locale, true, categoryPaths: $this->taxonomy->pathsForLocale($locale), tagPaths: $this->taxonomy->pathsForLocale($locale, 'tags'));
    }

    /** Reused by the central Pages route resolver; no slug fallback or draft publication.
     * @return array<string, mixed> */
    public function publishedContent(string $id, string $locale, bool $body = true): array
    {
        $this->locale($locale, false);
        $post = $this->blog->post($id);
        $view = $post instanceof Post ? $this->public->view($post, $locale) : null;

        if (!$post instanceof Post || !$view instanceof PublicView) {
            throw new NotFoundHttpException();
        }

        return $this->publicPost($post, $locale, $body, $body || null === $view->teaserMediaId ? [] : $this->media->publicImages([$view->teaserMediaId], $locale), categoryPaths: $this->taxonomy->pathsForLocale($locale), tagPaths: $this->taxonomy->pathsForLocale($locale, 'tags'));
    }

    /** @return array<string, mixed> */
    public function categories(string $locale, bool $admin = false): array
    {
        $this->locale($locale, $admin);

        return $this->taxonomy->items('categories', $locale, $admin);
    }

    /** @return array<string, mixed> */
    public function admin(string $kind, string $id): array
    {
        if ('posts' === $kind) {
            $p = $this->blog->post($id) ?? throw new NotFoundHttpException();

            $languages = $this->states?->forPost($p) ?? [];
            $states = array_column($languages, 'state');
            $waiting = \in_array('scheduled', $states, true) && !\in_array('published', $states, true);

            return ['trashed' => $p->trashed, 'id' => $p->id, 'kind' => $p->kind, 'version' => $p->version, 'categoryIds' => $p->categoryIds, 'tagIds' => $p->tagIds, 'status' => $p->status, 'publicationState' => $p->publicationState($this->clock->now(), $waiting), 'visibleFrom' => $p->visibleFrom?->format(DATE_ATOM), 'visibleUntil' => $p->visibleUntil?->format(DATE_ATOM), 'publishedAt' => $p->publishedAt?->format(DATE_ATOM), 'teaserMediaId' => $p->teaserMediaId, 'translations' => array_map(static fn (PostTranslation $t): array => ['locale' => $t->locale, 'title' => $t->title, 'slug' => $t->slug, 'excerpt' => $t->excerpt, 'bodyMarkdown' => $t->bodyMarkdown, 'seoTitle' => $t->seoTitle, 'metaDescription' => $t->metaDescription, 'teaserCaption' => $t->teaserCaption, 'noindex' => $t->noindex, 'nofollow' => $t->nofollow], $this->blog->postTranslations($id)), 'blocks' => $this->blocks?->forContent($id) ?? [], 'languageStates' => $languages];
        }

        return $this->taxonomy->admin($kind, $id);
    }

    /** @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array
    {
        $items = [];
        $now = $this->clock->now();
        $count = $this->blog->countPosts($now, null, null);

        for ($offset = 0; $offset < $count; $offset += 100) {
            foreach ($this->blog->posts($now, null, null, $offset, 100) as $post) {
                $alternates = [];

                $public = $this->public->of($post, true);

                foreach ($this->blog->postTranslations($post->id) as $t) {
                    $view = $this->public->view($post, $t->locale);

                    if ($view instanceof PublicView && \in_array($t->locale, $public, true) && $this->languages->allows($t->locale)) {
                        $alternates[] = ['locale' => $t->locale, 'path' => '/' . $t->locale . '/blog/' . $view->translation->slug];
                    }
                }

                foreach ($alternates as $a) {
                    $items[] = $a + ['alternates' => $alternates];
                }
            }
        }

        return [...$items, ...$this->taxonomy->sitemap()];
    }

    /** A positive projection for the paired website's Atom renderer; no body source or admin fields.
     * @return array{locale: string, href: string, category: ?array<string, mixed>, updatedAt: string, items: list<array{id: string, url: string, title: string, summary: string, publishedAt: string, updatedAt: string}>} */
    public function feed(string $locale, ?string $category = null): array
    {
        $this->locale($locale, false);
        $term = null === $category ? null : $this->taxonomy->resolve('categories', $locale, $category);
        $ids = null === $category ? null : $this->taxonomy->selectionIds('categories', $locale, $category);
        $now = $this->clock->now();
        $posts = $this->blog->search(new PostQuery($now, $locale, $ids, null, null, $now, limit: 20, excludeIds: $this->public->hiddenIn($locale)))['items'];
        $items = [];
        $updated = new \DateTimeImmutable('@0');
        $base = rtrim($this->publicBaseUrl, '/');

        foreach ($posts as $post) {
            $view = $this->public->view($post, $locale);

            if (!$view instanceof PublicView) {
                continue;
            }
            $row = $view->translation;
            $published = $post->publishedAt ?? throw new Rejected(Rejection::StoreUnavailable);
            $revision = $post->updatedAt ?? $published;
            $updated = max($updated, $revision, $published);
            $url = $base . '/' . $locale . '/blog/' . $row->slug;
            $items[] = ['id' => 'urn:uuid:' . $post->id, 'url' => $url, 'title' => ContentContacts::omit($row->title), 'summary' => ContentContacts::omit($row->excerpt), 'publishedAt' => $published->format(DATE_ATOM), 'updatedAt' => $revision->format(DATE_ATOM)];
        }
        $href = $base . '/' . $locale . '/blog/feed.xml' . (null === $term ? '' : '?category=' . rawurlencode($term['path']));

        return ['locale' => $locale, 'href' => $href, 'category' => $term, 'updatedAt' => $updated->format(DATE_ATOM), 'items' => $items];
    }

    /** @param array<string, array{variants: list<array{url: string, width: int, height: int, mime: string}>, alt: string}> $teasers
     * @param array<string, string> $categoryPaths
     * @param array<string, string> $tagPaths
     *
     * @return array<string, mixed> */
    private function publicPost(Post $post, string $locale, bool $body, array $teasers = [], array $categoryPaths = [], array $tagPaths = []): array
    {
        $translations = $this->blog->postTranslations($post->id);
        $view = $this->public->view($post, $locale) ?? throw new NotFoundHttpException();
        $t = $view->translation;
        $result = ['id' => $post->id, 'locale' => $locale, 'title' => ContentContacts::omit($t->title), 'slug' => $t->slug, 'excerpt' => ContentContacts::omit($t->excerpt), 'kind' => $post->kind, 'publishedAt' => 'post' === $post->kind ? $post->publishedAt?->format(DATE_ATOM) : null, 'teaserMediaId' => $view->teaserMediaId, 'teaserMedia' => $body ? $this->media->publicImage($view->teaserMediaId, $locale) : ($teasers[$view->teaserMediaId ?? ''] ?? null), 'categoryIds' => array_values(array_filter($post->categoryIds, static fn (string $id): bool => isset($categoryPaths[$id]))), 'tagIds' => array_values(array_filter($post->tagIds, static fn (string $id): bool => isset($tagPaths[$id]))), 'seo' => [...$t->seo(), 'title' => ContentContacts::omit($t->seo()['title']), 'description' => ContentContacts::omit($t->seo()['description'])]];

        if (null === $result['teaserMedia']) {
            // Preserve image precedence without publishing the missing/private media identity.
            if (null !== $view->teaserMediaId) {
                $result['seo']['hasHeadImage'] = true;
            }
            $result['teaserMediaId'] = null;
        }

        if ($body) {
            $caption = mb_trim(ContentContacts::omit($t->teaserCaption ?? ''));

            if ('post' === $post->kind && null !== $result['teaserMedia'] && '' !== $caption) {
                $result['teaserCaption'] = $caption;
            }
            $result['bodyHtml'] = $this->markdown->toSafeHtml($t->bodyMarkdown, $locale);
            $public = $this->public->of($post);
            $result['alternates'] = array_values(array_map(function (PostTranslation $a) use ($post): array {
                $slug = $this->public->view($post, $a->locale)?->translation->slug ?? $a->slug;

                return ['locale' => $a->locale, 'slug' => $slug, 'path' => '/' . $a->locale . '/blog/' . $slug];
            }, array_filter($translations, fn (PostTranslation $a): bool => \in_array($a->locale, $public, true) && $this->languages->allows($a->locale))));
        }

        return $result;
    }

    private function locale(string $locale, bool $admin = true): void
    {
        if (!\in_array($locale, BlogContent::LOCALES, true) || (!$admin && !$this->languages->allows($locale))) {
            throw new NotFoundHttpException();
        }
    }
}
