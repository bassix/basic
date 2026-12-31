<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\Snapshot;

/** Persistence port of the language states and snapshots (R-32-30, R-32-31). Writes run in the caller's transaction. */
interface LanguageStateStore
{
    /** Restores persistence after a rolled-back scheduled publication, before opening its failure-recording transaction. */
    public function resetAfterRollback(): void;

    /** The stored rows of a content by locale; an empty map means the content is still on the legacy model.
     * @return array<string, LanguageState> */
    public function states(string $contentId): array;

    /** Inserts or replaces the row of the state's content and locale. */
    public function save(LanguageState $state): void;
    public function snapshot(string $id): ?Snapshot;
    public function addSnapshot(Snapshot $snapshot): void;

    /** Keeps the newest `$keep` snapshots of the content and locale plus the ids in `$protected`; returns the number deleted.
     * @param list<string> $protected */
    public function prune(string $contentId, string $locale, int $keep, array $protected): int;

    /** Deletes the snapshots of languages that are `absent` or `not_planned` and older than the cutoff (R-32-33: a discarded draft goes after 30 days). */
    public function purgeDiscarded(\DateTimeImmutable $cutoff): int;

    /** Deletes the state rows and snapshots of a content. */
    public function deleteContent(string $contentId): void;

    /** Deletes one language's state row and snapshots. */
    public function deleteLanguage(string $contentId, string $locale): void;

    /** Scheduled languages whose time has come, oldest first.
     * @return list<array{contentId: string, locale: string}> */
    public function due(\DateTimeImmutable $now, ?int $limit = null): array;

    /** Contents whose first language should be public by now and is not (#3055): their post-level date has come, and still nobody
     * can read them.
     *
     * @return list<string> */
    public function waiting(\DateTimeImmutable $now): array;

    /** Contents that have state rows but no published language in `$locale`: not public there, whatever their post-level status says (R-32-34).
     * @return list<string> */
    public function hiddenIn(string $locale): array;

    /** The content whose published snapshot in `$locale` has this slug (the public URL of a content with states), or null.  */
    public function publishedSlugOwner(string $locale, string $slug): ?string;

    /** Writes the derived post-level `status` and `publishedAt` for listings (R-32-30): published when any language is, scheduled when only scheduled ones exist, else draft. */
    public function syncPost(string $contentId, \DateTimeImmutable $now): void;
}
