<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

/** Read-only server normalization and prospective route, never a simulated save. */
final readonly class PagePreview
{
    /** @param array<string, array{slug: string, automatic: bool}> $slugs
     * @param array<string, string> $paths */
    public function __construct(public array $slugs, public array $paths)
    {
    }
}
