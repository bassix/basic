<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\PagePublicationState;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/pages/bulk/publication-check', defaults: ['_action' => 'page.read', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PagePublicationState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPublicationChecks
{
    /** @param list<array<string,mixed>> $items */
    public function __construct(public array $items)
    {
    }
}
