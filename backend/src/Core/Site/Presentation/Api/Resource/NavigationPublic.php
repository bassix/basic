<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Site\Presentation\Api\NavigationState;

#[ApiResource(operations: [new Get(uriTemplate: '/navigation', cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true, 'no_cache' => true], normalizationContext: ['skip_null_values' => false], provider: NavigationState::class)])]
final readonly class NavigationPublic
{
    /** @param list<array<string, mixed>> $items
     * @param list<array<string, mixed>> $footer */
    public function __construct(public bool $initialized, public array $items, public array $footer = [])
    {
    }
}
