<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

/** One selection shared by the count and page queries. Non-null publicAt selects public posts only; null keeps both content kinds for admins. Null categories means no category filter. */
final readonly class PostQuery
{
    /** @param ?list<string> $categoryIds
     * @param ?list<string> $excludeIds contents that are not public in the locale (see PublicLanguages::hiddenIn) */
    public function __construct(public ?\DateTimeImmutable $publicAt, public ?string $locale, public ?array $categoryIds, public ?string $tagId, public ?string $status, public \DateTimeImmutable $now, public int $offset = 0, public int $limit = 10, public string $search = '', public ?array $excludeIds = null)
    {
    }
}
