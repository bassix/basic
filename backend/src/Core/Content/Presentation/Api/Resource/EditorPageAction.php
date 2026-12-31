<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\PageAdministrationState;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/pages/{id}/trash', defaults: ['_action' => 'page.delete', '_fresh_password' => false, '_page_action' => 'trash'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PageAdministrationState::class),
    new Post(uriTemplate: '/admin/pages/{id}/restore', defaults: ['_action' => 'page.delete', '_fresh_password' => false, '_page_action' => 'restore'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PageAdministrationState::class),
    new Delete(uriTemplate: '/admin/pages/{id}', defaults: ['_action' => 'page.delete', '_fresh_password' => true, '_page_action' => 'delete'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: PageAdministrationState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPageAction
{
    public function __construct(public string $id, public bool $changed, public ?string $reason)
    {
    }
}
