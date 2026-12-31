<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\LanguageTransitions;
use App\Core\Blog\Domain\LegacyLanguageStates;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\PlannedTime;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** The admin view of the language states of a content row for the language strip (R-32-37): all site languages, derived for a content that is still on the legacy model. */
final readonly class ReadLanguageStates
{
    public function __construct(private BlogRepository $blog, private LanguageStateStore $states, private Clock $clock, private SiteLanguages $languages = new SiteLanguages())
    {
    }

    /** @return list<array{locale: string, state: string, publishFailure: ?string, version: int, hasTranslation: bool, publishAt: ?string, publishedAt: ?string, overdue: bool, unpublishedChanges: bool, transitions: list<string>}>
     * @throws NotFoundHttpException for an unknown content */
    public function forContent(string $id): array
    {
        try {
            BlogContent::uuid($id);
        } catch (\InvalidArgumentException) {
            throw new NotFoundHttpException();
        }

        return $this->forPost($this->blog->post($id) ?? throw new NotFoundHttpException());
    }

    /** @return list<array{locale: string, state: string, publishFailure: ?string, version: int, hasTranslation: bool, publishAt: ?string, publishedAt: ?string, overdue: bool, unpublishedChanges: bool, transitions: list<string>}> */
    public function forPost(Post $post): array
    {
        $translated = array_map(static fn (PostTranslation $row): string => $row->locale, $this->blog->postTranslations($post->id));
        $stored = $this->states->states($post->id);
        $derived = [] === $stored ? LegacyLanguageStates::derive($post->status, $post->publishedAt, $translated, $this->clock->now()) : [];
        $rows = [];

        foreach (BlogContent::LOCALES as $locale) {
            if (!$this->languages->allows($locale)) {
                continue;
            }
            $state = $stored[$locale] ?? null;
            $status = $state->status ?? $derived[$locale] ?? LanguageStatus::Absent;
            $draft = null === $state?->draftSnapshotId ? null : $this->states->snapshot($state->draftSnapshotId);
            $published = null === $state?->publishedSnapshotId ? null : $this->states->snapshot($state->publishedSnapshotId);
            $rows[] = [
                'locale'             => $locale,
                'state'              => $status->value,
                'publishFailure'     => $state?->publishFailure,
                'version'            => $state->version ?? 0,
                'hasTranslation'     => \in_array($locale, $translated, true),
                'publishAt'          => $state?->publishAt?->format(\DATE_ATOM),
                'publishedAt'        => ($state instanceof LanguageState && $state->publishedAt instanceof \DateTimeImmutable ? $state->publishedAt : (LanguageStatus::Published === $status ? $post->publishedAt : null))?->format(\DATE_ATOM),
                'overdue'            => LanguageStatus::Scheduled === $status && !$post->trashed && PlannedTime::missed($state?->publishAt, $this->clock->now()),
                'unpublishedChanges' => $draft instanceof \App\Core\Blog\Domain\Snapshot && $published instanceof \App\Core\Blog\Domain\Snapshot && $draft->digest !== $published->digest,
                'transitions'        => array_values(array_map(static fn (LanguageStatus $to): string => $to->value, array_filter(LanguageStatus::cases(), static fn (LanguageStatus $to): bool => LanguageTransitions::allowed($status, $to)))),
            ];
        }

        return $rows;
    }
}
