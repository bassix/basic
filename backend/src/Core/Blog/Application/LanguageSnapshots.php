<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Shared\Application\Clock;
use Symfony\Component\Uid\Uuid;

/** Builds snapshots from the working copy (the live translation and block rows) and keeps the draft snapshots current (R-32-31). */
final readonly class LanguageSnapshots
{
    public const int KEEP = 10;

    public function __construct(private LanguageStateStore $states, private BlockStore $blocks, private Clock $clock, private CurrentActor $actor)
    {
    }

    /** A snapshot of the working copy of one language; the blocks carry the shared values and this language's values only. */
    public function capture(Post $post, PostTranslation $t, string $kind): Snapshot
    {
        $blocks = array_map(static fn (\App\Core\Content\Domain\Block $block): array => ['translations' => isset($block->texts[$t->locale]) ? [$t->locale => $block->texts[$t->locale]] : []] + $block->toArray(), $this->blocks->find($post->id));

        return new Snapshot(Uuid::v7()->toRfc4122(), $post->id, $t->locale, $kind, $blocks, $t->title, $t->slug, $t->excerpt, $t->bodyMarkdown, $t->seoTitle, $t->metaDescription, $t->noindex, $t->nofollow, $post->teaserMediaId, $this->clock->now(), $this->actor->id(), Snapshot::digestOf($blocks, $t->title, $t->slug, $t->excerpt, $t->bodyMarkdown, $t->seoTitle, $t->metaDescription, $t->noindex, $t->nofollow, $post->teaserMediaId, $t->teaserCaption), $t->teaserCaption);
    }

    /** Makes the draft snapshot of a language equal to the working copy; a new snapshot only when the text changed. Returns the (possibly unchanged) state. */
    public function refreshDraft(Post $post, PostTranslation $t, LanguageState $state): LanguageState
    {
        $current = null === $state->draftSnapshotId ? null : $this->states->snapshot($state->draftSnapshotId);
        $fresh = $this->capture($post, $t, 'draft');

        if ($current instanceof Snapshot && $current->digest === $fresh->digest) {
            return $state;
        }
        $this->states->addSnapshot($fresh);
        $next = $state->with($state->status, $fresh->id, $state->publishedSnapshotId, $state->publishAt, $state->publishedAt, $state->releasePlan, $state->publishFailure);
        $this->states->save($next);
        $this->prune($next);

        return $next;
    }

    /** A content save is "save draft": every language that is draft, scheduled or published gets a current draft snapshot.
     * @param list<PostTranslation> $translations */
    public function refresh(Post $post, array $translations): void
    {
        foreach ($this->states->states($post->id) as $locale => $state) {
            $t = array_find($translations, static fn (PostTranslation $row): bool => $row->locale === $locale);

            if ($t instanceof PostTranslation && \in_array($state->status, [LanguageStatus::Draft, LanguageStatus::Scheduled, LanguageStatus::Published], true)) {
                $this->refreshDraft($post, $t, $state);
            }
        }
    }

    public function prune(LanguageState $state): void
    {
        $this->states->prune($state->contentId, $state->locale, self::KEEP, array_values(array_filter([$state->draftSnapshotId, $state->publishedSnapshotId], static fn (?string $id): bool => null !== $id)));
    }
}
