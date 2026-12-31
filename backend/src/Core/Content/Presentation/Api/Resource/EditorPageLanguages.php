<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\PagePublicationState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/pages/{id}/languages', defaults: ['_action' => 'page.read'], stateless: false, provider: PagePublicationState::class),
    new Post(uriTemplate: '/admin/pages/{id}/languages/{locale}/state', uriVariables: ['id', 'locale'], defaults: ['_action' => 'page.write', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PagePublicationState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPageLanguages
{
    /** @param list<array<string,mixed>> $languages */
    public function __construct(public array $languages)
    {
    }
}
