<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use App\Core\Media\Presentation\Api\MediaFolderState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/media-folders', defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaFolderState::class),
    new Get(uriTemplate: '/admin/media-folders/{id}', uriVariables: ['id'], defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaFolderState::class),
    new Get(uriTemplate: '/admin/media-folders/{id}/deletion-preview', uriVariables: ['id'], defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaFolderState::class),
    new Post(uriTemplate: '/admin/media-folders', defaults: ['_action' => 'media.update', '_fresh_password' => false], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaFolderState::class),
    new Post(uriTemplate: '/admin/media-folders/{id}/move', uriVariables: ['id'], defaults: ['_action' => 'media.update', '_fresh_password' => false], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaFolderState::class),
    new Patch(uriTemplate: '/admin/media-folders/{id}', inputFormats: ['json' => ['application/merge-patch+json']], uriVariables: ['id'], defaults: ['_action' => 'media.update', '_fresh_password' => false], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaFolderState::class),
    new Delete(uriTemplate: '/admin/media-folders/{id}', uriVariables: ['id'], defaults: ['_action' => 'media.delete', '_fresh_password' => true], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaFolderState::class),
])]
final class MediaFolderRecord
{
}
