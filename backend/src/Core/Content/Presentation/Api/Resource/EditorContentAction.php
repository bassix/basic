<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Post;
use App\Core\Content\Presentation\Api\ContentAdministrationState;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/contents/{id}/trash', defaults: ['_action' => 'content.delete', '_fresh_password' => false, '_content_action' => 'trash'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
    new Post(uriTemplate: '/admin/contents/{id}/restore', defaults: ['_action' => 'content.delete', '_fresh_password' => false, '_content_action' => 'restore'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
    new Delete(uriTemplate: '/admin/contents/{id}', defaults: ['_action' => 'content.delete', '_fresh_password' => true, '_content_action' => 'delete'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorContentAction
{
    /** @param list<array<string,mixed>> $usedOn */
    public function __construct(public string $id, public bool $changed, public ?string $reason, public int $usedOnCount = 0, public array $usedOn = [])
    {
    }
}
