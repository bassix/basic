<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\PublicView;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\PlannedTime;
use App\Core\Site\Application\PageContent;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

/** Pages reuses the existing editorial validation, media-readiness and publication model. */
final readonly class EditorialPageContent implements PageContent
{
    /** Rows selected by change time or publication order that the admin Content list covers; beyond it the list reports `truncated`. */
    public const int LIMIT = 5000;

    public function __construct(private ReadBlog $read, private WriteBlog $write, private BlogRepository $blog, private Clock $clock, private PublicBlocks $blocks, private PublicLanguages $languages, private TaxonomyRepository $taxonomy, private LanguageStateStore $states, private int $limit = self::LIMIT)
    {
    }
    public function assertPlacementVersion(string $id, int $version): void
    {
        $this->write->assertPlacementVersion($id, $version);
    }
    public function admin(string $id): array
    {
        return $this->read->admin('posts', $id);
    }
    public function published(string $id, string $locale, bool $body = true): ?array
    {
        try {
            // `bodyHtml` stays next to `blocks` for one release (decision 10 of #936); the blocks only where the body is wanted, never on cards.
            $post = $this->blog->post($id);
            $view = $post instanceof \App\Core\Blog\Domain\Post ? $this->languages->view($post, $locale) : null;

            if (!$view instanceof PublicView) {
                return null;
            }
            // A language with states is read from its published snapshot (a newer draft is invisible), the legacy model from the live rows.
            $blocks = $view->snapshot instanceof \App\Core\Blog\Domain\Snapshot ? $this->blocks->project($view->snapshot->blockObjects(), $locale) : $this->blocks->forContent($id, $locale);

            return [...$this->read->publishedContent($id, $locale, $body), 'updatedAt' => $view->updatedAt?->format(DATE_ATOM), ...($body ? ['blocks' => $blocks] : [])];
        } catch (NotFoundHttpException) {
            return null;
        }
    }
    public function publicationDates(array $ids): array
    {
        return $this->blog->publicationDates($ids);
    }
    public function tags(array $contentIds): array
    {
        return $this->taxonomy->publicTags($contentIds);
    }
    public function tagAlias(string $locale, string $slug): ?array
    {
        if ($this->taxonomy->slugUsed(\App\Core\Blog\Domain\TaxonomyType::Tag, $locale, 'root', $slug, \App\Core\Blog\Domain\Term::DEFAULT_ID)) {
            return null;
        }

        $renamed = $this->taxonomy->alias($locale, $slug, 'slug');

        if (null !== $renamed) {
            return ['id' => $renamed, 'locale' => $locale];
        }
        $merged = $this->taxonomy->alias($locale, $slug, 'tag');

        return null === $merged ? null : ['id' => $merged, 'locale' => null];
    }
    public function available(string $id, bool $indexable = false): array
    {
        $post = $this->blog->post($id);

        return $post instanceof \App\Core\Blog\Domain\Post ? $this->languages->of($post, $indexable) : [];
    }
    public function index(string $search, ?string $status, ?string $language, ?string $kind = null, ?array $excludeIds = null, ?string $tag = null, ?string $publicationDirection = null): array
    {
        $now = $this->clock->now();
        $found = $this->blog->index($search, $status, $language, $now, $this->limit + 1, $kind, $excludeIds, $tag, $publicationDirection);
        $posts = \array_slice($found, 0, $this->limit);
        $languages = $this->blog->languagesOf(array_map(static fn (\App\Core\Blog\Domain\Post $post): string => $post->id, $posts));

        $overdue = $this->overdue($now);
        $waiting = array_fill_keys($this->states->waiting($now), true);

        return ['truncated' => \count($found) > $this->limit, 'rows' => array_map(fn (\App\Core\Blog\Domain\Post $post): array => $this->describe($post, $now, $languages[$post->id] ?? [], $overdue, $waiting), $posts)];
    }
    public function row(string $id): ?array
    {
        $post = $this->blog->post($id);
        $now = $this->clock->now();

        return $post instanceof \App\Core\Blog\Domain\Post ? $this->describe($post, $now, $this->blog->languagesOf([$id])[$id] ?? [], $this->overdue($now), array_fill_keys($this->states->waiting($now), true)) : null;
    }
    public function save(?string $id, array $body): string
    {
        return $this->write->save($id, $body, fromStructure: true);
    }
    public function copy(string $id): string
    {
        $body = $this->admin($id);
        unset($body['id'], $body['version'], $body['publicationState'], $body['languageStates'], $body['trashed']);

        foreach (['categoryIds', 'tagIds'] as $field) {
            $body[$field] = array_values(array_filter($body[$field], fn (string $termId): bool => false === $this->blog->term($termId)?->trashed));
        }
        $body['status'] = 'draft';
        $body['publishedAt'] = null;
        $body['visibleFrom'] = null;
        $body['visibleUntil'] = null;
        $slug = 'content-' . Uuid::v7()->toRfc4122();

        /** @var list<array<string, mixed>> $rows */
        $rows = $body['translations'];

        foreach ($rows as &$row) {
            $row['slug'] = $slug;
        }
        $body['translations'] = $rows;

        // The copy gets its own block ids; a block this code cannot handle is not copied (it could not be validated).
        $body['blocks'] = array_values(array_map(static fn (array $block): array => ['id' => Uuid::v7()->toRfc4122()] + array_diff_key($block, ['id' => 1, 'unavailable' => 1]), array_filter($body['blocks'] ?? [], static fn (array $block): bool => false === ($block['unavailable'] ?? false))));

        return $this->write->save(null, $body, storedCopy: true);
    }

    /** The content with a language whose planned time passed without a run of the schedule (#3055): none, while it runs.
     * @return array<string, true> */
    private function overdue(\DateTimeImmutable $now): array
    {
        return array_fill_keys(array_column($this->states->due(PlannedTime::missedBefore($now)), 'contentId'), true);
    }

    /** @param list<array{locale: string, title: string, slug: string}> $languages
     * @param array<string, true> $overdue
     * @param array<string, true> $waiting
     *
     * @return array{id: string, kind: string, status: string, trashed: bool, publicationState: string, overdue: bool, publishedAt: ?string, visibleFrom: ?string, visibleUntil: ?string, changedAt: ?string, languages: list<array{locale: string, title: string, slug: string}>} */
    private function describe(\App\Core\Blog\Domain\Post $post, \DateTimeImmutable $now, array $languages, array $overdue, array $waiting): array
    {
        return [
            'id'               => $post->id, 'kind' => $post->kind, 'status' => $post->status,
            'publicationState' => $post->publicationState($now, isset($waiting[$post->id])), 'overdue' => isset($overdue[$post->id]), 'trashed' => $post->trashed,
            'publishedAt'      => $post->publishedAt?->format(\DATE_ATOM), 'changedAt' => ($post->updatedAt ?? $post->publishedAt)?->format(\DATE_ATOM),
            'visibleFrom'      => $post->visibleFrom?->format(DATE_ATOM), 'visibleUntil' => $post->visibleUntil?->format(DATE_ATOM),
            'languages'        => $languages,
        ];
    }
}
