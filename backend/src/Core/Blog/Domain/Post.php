<?php

declare(strict_types=1);

namespace App\Core\Blog\Domain;

class Post
{
    /**
     * teaserMediaId is deliberately a nullable UUID without a media FK. Package #687 or #690 may add the link later.
     *
     * @param list<string> $categoryIds
     * @param list<string> $tagIds
     */
    public function __construct(
        public readonly string $id,
        public readonly array $categoryIds,
        public readonly string $status = 'draft',
        public readonly ?\DateTimeImmutable $publishedAt = null,
        public readonly ?string $teaserMediaId = null,
        public readonly int $version = 1,
        public readonly array $tagIds = [],
        public readonly ?\DateTimeImmutable $updatedAt = null,
        public readonly string $kind = 'post',
        public readonly ?\DateTimeImmutable $visibleFrom = null,
        public readonly ?\DateTimeImmutable $visibleUntil = null,
        public readonly bool $trashed = false,
    ) {
        BlogContent::uuid($id);

        if ($visibleFrom instanceof \DateTimeImmutable && $visibleUntil instanceof \DateTimeImmutable && $visibleUntil <= $visibleFrom) {
            throw new \InvalidArgumentException('Invalid visibility period.');
        }

        if (!\in_array($kind, ['page', 'post'], true) || $version < 1 || !\in_array($status, ['draft', 'published'], true) || ('published' === $status && !$publishedAt instanceof \DateTimeImmutable) || !array_is_list($categoryIds) || \count($categoryIds) > 20 || \count($categoryIds) !== \count(array_unique($categoryIds)) || !array_is_list($tagIds) || \count($tagIds) > 100 || \count($tagIds) !== \count(array_unique($tagIds))) {
            throw new \InvalidArgumentException('Invalid post state or categories.');
        }

        foreach ([...$categoryIds, ...$tagIds] as $termId) {
            BlogContent::uuid($termId);
        }

        if (null !== $teaserMediaId) {
            BlogContent::uuid($teaserMediaId);
        }
    }

    public function publishesOnSave(?self $previous, \DateTimeImmutable $now): bool
    {
        return match ($this->publicationState($now)) {
            'scheduled' => true,
            'published' => true !== $previous?->isPublic($now),
            default     => false,
        };
    }

    public function isPublic(\DateTimeImmutable $now): bool
    {
        return 'published' === $this->publicationState($now);
    }

    public function withinPeriod(\DateTimeImmutable $now): bool
    {
        return (!$this->visibleFrom instanceof \DateTimeImmutable || $this->visibleFrom <= $now) && (!$this->visibleUntil instanceof \DateTimeImmutable || $now < $this->visibleUntil);
    }

    /** `$waiting`: no language of it is public and one is planned. Then its date alone publishes nothing (#3055). */
    public function publicationState(\DateTimeImmutable $now, bool $waiting = false): string
    {
        $state = 'draft' === $this->status ? 'draft' : (($this->publishedAt > $now || $this->visibleFrom > $now) ? 'scheduled' : (($this->visibleUntil instanceof \DateTimeImmutable && $this->visibleUntil <= $now) ? 'expired' : 'published'));

        return $waiting && 'published' === $state ? 'scheduled' : $state;
    }
}
