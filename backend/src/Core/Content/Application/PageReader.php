<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface PageReader
{
    public function byPath(string $locale, string $path, int $number = 1): ?PublishedPage;
    public function published(string $pageId, string $locale): ?PublishedPage;

    /** @return list<PublishedContent> */
    public function contents(string $pageId, string $locale): array;
}
