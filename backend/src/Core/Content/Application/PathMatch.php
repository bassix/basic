<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

final readonly class PathMatch
{
    public function __construct(public ?string $pageId, public string $locale, public string $path, public bool $current, public ?string $entryId = null)
    {
    }
}
