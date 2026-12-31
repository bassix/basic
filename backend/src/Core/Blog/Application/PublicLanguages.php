<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * The one function that says which languages of a content row are public (R-32-34). Page resolution (404), alternates,
 * the sitemap, hreflang, the language switch, listings, feeds and the blog endpoints all ask it; nothing else reads a
 * publication state. A content with state rows is public in a language only while that language is `published`, and
 * then from its published snapshot (a newer draft stays invisible). A content without rows is on the legacy model and
 * behaves as before: public when the post is published and its time has come, in every language it has.
 */
final readonly class PublicLanguages
{
    public function __construct(private BlogRepository $blog, private LanguageStateStore $states, private Clock $clock, private ?ContentModel $model = null, private ?\App\Core\Shared\Application\ModuleGate $modules = null)
    {
    }

    /** @return list<string> locales, sorted */
    public function of(Post $post, bool $indexable = false): array
    {
        if (('page' !== $post->kind && false === $this->modules?->isActive(ModuleRegistry::BLOG)) || $post->trashed || $this->blog->isTrashed($post->id) || !$post->withinPeriod($this->clock->now())) {
            return [];
        }
        $states = $this->states($post);

        if ([] === $states) {
            if (!$post->isPublic($this->clock->now())) {
                return [];
            }

            return array_values(array_map(static fn (PostTranslation $row): string => $row->locale, array_filter($this->blog->postTranslations($post->id), static fn (PostTranslation $row): bool => !$indexable || !$row->noindex)));
        }
        $locales = [];

        foreach ($states as $locale => $state) {
            $snapshot = LanguageStatus::Published === $state->status && null !== $state->publishedSnapshotId ? $this->states->snapshot($state->publishedSnapshotId) : null;

            if ($snapshot instanceof \App\Core\Blog\Domain\Snapshot && (!$indexable || !$snapshot->noindex)) {
                $locales[] = $locale;
            }
        }
        sort($locales);

        return $locales;
    }

    /** Contents that must not list in a language although their post-level status says published (R-32-34): the exclusion list of the SQL list and feed queries, so `total` and the pages count only public rows.
     * @return list<string> */
    public function hiddenIn(string $locale): array
    {
        $hidden = $this->states->hiddenIn($locale);

        return array_values(array_unique([...($this->model instanceof ContentModel ? array_diff($hidden, $this->model->stagedStates()) : $hidden), ...$this->blog->outsidePeriod($this->clock->now())]));
    }

    /** The content a public slug belongs to: the slug of the published snapshot for a content with states (a live or draft slug is not an address, R-32-66), the live slug otherwise. */
    public function contentBySlug(string $locale, string $slug): ?Post
    {
        $owner = $this->states->publishedSlugOwner($locale, $slug);

        if (null !== $owner && $this->model instanceof ContentModel && $this->model->hidesStates($owner)) {
            $owner = null;
        }

        if (null !== $owner) {
            $post = $this->blog->post($owner);

            return $post instanceof Post && !$post->trashed && !$this->blog->isTrashed($post->id) && $post->withinPeriod($this->clock->now()) ? $post : null;
        }
        $t = $this->blog->translation($locale, $slug);
        $post = $t instanceof PostTranslation ? $this->blog->post($t->postId) : null;

        return $post instanceof Post && !$post->trashed && !$this->blog->isTrashed($post->id) && $post->withinPeriod($this->clock->now()) && [] === $this->states($post) ? $post : null;
    }

    /** What visitors see in one language, or null when the language is not public. */
    public function view(Post $post, string $locale): ?PublicView
    {
        if (('page' !== $post->kind && false === $this->modules?->isActive(ModuleRegistry::BLOG)) || $post->trashed || $this->blog->isTrashed($post->id) || !$post->withinPeriod($this->clock->now())) {
            return null;
        }
        $states = $this->states($post);

        if ([] === $states) {
            if (!$post->isPublic($this->clock->now())) {
                return null;
            }
            $row = array_find($this->blog->postTranslations($post->id), static fn (PostTranslation $row): bool => $row->locale === $locale);

            return $row instanceof PostTranslation ? new PublicView($row, null, $post->teaserMediaId, $post->updatedAt) : null;
        }
        $state = $states[$locale] ?? null;
        $snapshot = null !== $state && LanguageStatus::Published === $state->status && null !== $state->publishedSnapshotId ? $this->states->snapshot($state->publishedSnapshotId) : null;

        return $snapshot instanceof \App\Core\Blog\Domain\Snapshot ? new PublicView($snapshot->translation(), $snapshot, $snapshot->teaserMediaId, $snapshot->createdAt) : null;
    }

    /** The stored rows of a content as the public may see them: none while the upgrade has staged them and not committed (R-32-72).
     * @return array<string, \App\Core\Blog\Domain\LanguageState> */
    private function states(Post $post): array
    {
        return $this->model instanceof ContentModel && $this->model->hidesStates($post->id) ? [] : $this->states->states($post->id);
    }
}
