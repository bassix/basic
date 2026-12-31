<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface ContentReader
{
    public function published(string $contentId, string $locale): ?PublishedContent;

    /** @return list<PageUsage> */
    public function usages(string $contentId): array;

    /** @param list<array{contentId: string, zone: string, position: int}> $placements
     * @return list<PublishedContent> */
    public function ordered(array $placements, string $locale): array;
}
