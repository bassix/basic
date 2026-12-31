<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface PostReads
{
    /** @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int} */
    public function posts(string $locale, int $page = 1, ?string $listing = null, ?string $category = null, ?string $tag = null): array;

    /** @return list<array<string,mixed>> */
    public function terms(string $locale, string $kind): array;
}
