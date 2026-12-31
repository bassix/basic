<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

final readonly class PageUsage
{
    public function __construct(public string $pageId)
    {
    }
}
