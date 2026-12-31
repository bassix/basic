<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/**
 * An immutable snapshot of one revision of a legal document (imprint, privacy or terms, per locale; SR-07). It is mapped
 * only so that the schema has one description; the repository reads it with DBAL and never persists or flushes it.
 * Every change is a compare-and-set statement of the repository against `lockVersion`. A published revision never
 * changes again; only its `live` marker is cleared when a newer revision takes over, and that revision keeps the state
 * `published`. `live` is 1 for the one live revision of a kind and locale and null for all others, so the unique index
 * over (kind, locale, live) lets the database refuse a second live revision (null values never collide).
 * `baseVersion` is the version number of the live revision when the draft was created (0: none was live); a draft
 * whose base is no longer the live revision is never published (SR-07, no silent overwrite of another editor's work).
 */
class LegalRevision
{
    public const array KINDS = ['imprint', 'privacy', 'terms'];

    /** The page name of the public legal API for each kind. */
    public const array SLUGS = ['imprint' => 'legal-notice', 'privacy' => 'privacy', 'terms' => 'terms'];

    public const string DRAFT = 'draft';

    public const string PUBLISHED = 'published';

    public const int MAX_TITLE = 200;

    public const int MAX_BODY_BYTES = 262144;

    public function __construct(
        public readonly string $id,
        public readonly string $kind,
        public readonly string $locale,
        public readonly int $version,
        public readonly string $state,
        public readonly ?int $live,
        public readonly string $title,
        public readonly string $body,
        public readonly string $authorId,
        public readonly int $lockVersion,
        public readonly \DateTimeImmutable $createdAt,
        public readonly ?\DateTimeImmutable $publishedAt,
        public readonly int $baseVersion = 0,
        public readonly ?\DateTimeImmutable $updatedAt = null,
    ) {
        if (!\in_array($kind, self::KINDS, true) || !\in_array($locale, Settings::LOCALES, true) || $version < 1 || !\in_array($state, [self::DRAFT, self::PUBLISHED], true)) {
            throw new \InvalidArgumentException('Unknown legal document kind, locale or state.');
        }
        self::assertContent($title, $body);
    }

    /** The time of the last change: a revision written before `updatedAt` existed falls back to its publication or creation time. */
    public function changedAt(): \DateTimeImmutable
    {
        return $this->updatedAt ?? $this->publishedAt ?? $this->createdAt;
    }

    /** A revision needs a one-line title and a non-empty body, both valid UTF-8 within the size limits. */
    public static function assertContent(string $title, string $body): void
    {
        if ('' === trim($title) || mb_strlen($title) > self::MAX_TITLE || 1 === preg_match('/[\p{Cc}\x{2028}\x{2029}]/u', $title) || !mb_check_encoding($title, 'UTF-8') || !mb_check_encoding($body, 'UTF-8') || '' === trim($body) || \strlen($body) > self::MAX_BODY_BYTES) {
            throw new \InvalidArgumentException('A revision needs a one-line title and a body within the size limit.');
        }
    }
}
