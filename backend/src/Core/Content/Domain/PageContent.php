<?php

declare(strict_types=1);

namespace App\Core\Content\Domain;

final readonly class PageContent
{
    public function __construct(public string $contentId, public string $zone = 'main', public int $position = 0)
    {
        if ('main' !== $zone || $position < 0) {
            throw new \InvalidArgumentException('Invalid page content placement.');
        }
    }
}
