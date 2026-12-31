<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\PageAdministrationState;

/** The route permits selection; each item enforces page.delete/page.publish and delete's password gate. */
#[ApiResource(operations: [new Post(uriTemplate: '/admin/pages/bulk', defaults: ['_action' => 'page.read', '_fresh_password' => 'page_bulk'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PageAdministrationState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPageBulk
{
    /** @param list<array<string,mixed>> $items */
    public function __construct(public array $items)
    {
    }
}
