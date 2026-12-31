<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Put;
use App\Core\Content\Presentation\Api\ContentAdministrationState;

/** Mutations return identifiers only; block texts require a separate content.read grant. */
#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/contents', defaults: ['_action' => 'content.write', '_fresh_password' => false], stateless: false, status: 201, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
    new Put(uriTemplate: '/admin/contents/{id}', defaults: ['_action' => 'content.write', '_fresh_password' => false], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 200, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
    new Post(uriTemplate: '/admin/contents/{id}/copy', defaults: ['_action' => 'content.write', '_fresh_password' => false, '_content_action' => 'copy'], requirements: ['id' => '[0-9a-f-]{36}'], stateless: false, status: 201, read: false, deserialize: false, validate: false, processor: ContentAdministrationState::class),
])]
final readonly class EditorContentWrite
{
    public function __construct(public string $id, public int $version)
    {
    }
}
