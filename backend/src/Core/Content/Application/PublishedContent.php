<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

final readonly class PublishedContent
{
    /** @param list<array<string, mixed>> $blocks */
    public function __construct(public string $id, public string $zone, public array $blocks)
    {
    }
}
