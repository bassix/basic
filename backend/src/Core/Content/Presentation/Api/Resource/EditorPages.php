<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\PageAdministrationState;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/pages', defaults: ['_action' => 'page.read'], stateless: false, provider: PageAdministrationState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPages
{
    /** @param list<array<string,mixed>> $items */
    public function __construct(public array $items, public int $total, public int $activeTotal, public int $trashTotal, public int $page, public int $pages)
    {
    }
}
