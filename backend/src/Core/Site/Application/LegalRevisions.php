<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\LegalRevision;

/**
 * Revisions of the legal documents (SR-07). Reads return immutable snapshots; every write is one compare-and-set
 * against the lock version of the revision the caller saw and ends in a {@see LegalRevisionConflict} when it lost.
 */
interface LegalRevisions
{
    public function find(string $id): ?LegalRevision;

    /** The live revision of a kind in a locale, never a draft; null when none was published (the file template stays the source). */
    public function published(string $kind, string $locale): ?LegalRevision;

    /** @return list<LegalRevision> per kind and locale the live revision and the draft with the highest version (when it is still a draft), ordered by kind, locale, version */
    public function current(): array;

    /** @return list<LegalRevision> every revision of a kind in a locale, newest version first */
    public function history(string $kind, string $locale): array;

    /**
     * Adds a draft with the next version number, based on the revision that is live now (`baseVersion`, 0 when none); a
     * writer that lost the race for the number gets a conflict. With $expectedBase the live revision must be the one the
     * editor started from (0: none), else a conflict and nothing is written: the draft never records a base its editor
     * has not seen, so a publication it did not see cannot be replaced by it.
     */
    public function addDraft(string $kind, string $locale, string $title, string $body, string $authorId, \DateTimeImmutable $now, ?int $expectedBase = null): LegalRevision;

    /** Changes a draft that is still a draft and still at $expectedVersion; returns the new snapshot. */
    public function reviseDraft(string $id, int $expectedVersion, string $title, string $body, \DateTimeImmutable $now): LegalRevision;

    /** Publishes a draft at $expectedVersion and retires the revision that was live, in one transaction; a conflict unless the revision that is live now is exactly the draft's base. Returns the new snapshot. */
    public function publish(string $id, int $expectedVersion, \DateTimeImmutable $now): LegalRevision;
}
