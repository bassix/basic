<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

/** One `(content, locale)` row of `content_language_state` (R-32-30). `version` counts the changes of this row. */
final readonly class LanguageState
{
    /** @param array{ids: list<string>, actor: string, names?: array<string, string>}|null $releasePlan */
    public function __construct(
        public string $contentId,
        public string $locale,
        public LanguageStatus $status,
        public ?string $draftSnapshotId = null,
        public ?string $publishedSnapshotId = null,
        public ?\DateTimeImmutable $publishAt = null,
        public ?\DateTimeImmutable $publishedAt = null,
        public int $version = 1,
        public ?array $releasePlan = null,
        public ?string $publishFailure = null,
    ) {
        BlogContent::uuid($contentId);

        if (!\in_array($locale, BlogContent::LOCALES, true) || $version < 1 || (LanguageStatus::Scheduled === $status && !$publishAt instanceof \DateTimeImmutable) || (LanguageStatus::Published === $status && (null === $publishedSnapshotId || !$publishedAt instanceof \DateTimeImmutable))) {
            throw new \InvalidArgumentException('Invalid language state.');
        }
    }

    /** @param array{ids: list<string>, actor: string, names?: array<string, string>}|null $releasePlan */
    public function with(LanguageStatus $status, ?string $draft, ?string $published, ?\DateTimeImmutable $publishAt, ?\DateTimeImmutable $publishedAt, ?array $releasePlan = null, ?string $publishFailure = null): self
    {
        return new self($this->contentId, $this->locale, $status, $draft, $published, $publishAt, $publishedAt, $this->version + 1, $releasePlan, $publishFailure);
    }
}
