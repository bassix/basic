<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use App\Core\Media\Presentation\Api\MediaAdminState;
use App\Core\Media\Presentation\Api\MediaRegenerationState;
use App\Core\Media\Presentation\Api\MediaReleaseState;

#[ApiResource(operations: [
    new Post(uriTemplate: '/admin/media/{id}/trash', inputFormats: ['json' => ['application/json']], uriVariables: ['id'], defaults: ['_action' => 'media.delete', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaAdminState::class),
    new Post(uriTemplate: '/admin/media/{id}/restore', inputFormats: ['json' => ['application/json']], uriVariables: ['id'], defaults: ['_action' => 'media.delete', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaAdminState::class),
    new Post(uriTemplate: '/admin/media/{id}/regenerate', inputFormats: ['json' => ['application/json']], uriVariables: ['id'], defaults: ['_action' => 'media.update', '_fresh_password' => false], stateless: false, status: 202, read: false, deserialize: false, validate: false, serialize: false, processor: MediaRegenerationState::class),
    new Post(uriTemplate: '/admin/media/{id}/release', inputFormats: ['json' => ['application/json']], uriVariables: ['id'], defaults: ['_action' => 'media.publish', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaReleaseState::class),
    new Get(uriTemplate: '/admin/media', defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaAdminState::class),
    new Get(uriTemplate: '/admin/media/{id}/usages', uriVariables: ['id'], defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaAdminState::class),
    new Get(uriTemplate: '/admin/media/{id}', uriVariables: ['id'], defaults: ['_action' => 'media.read'], stateless: false, serialize: false, provider: MediaAdminState::class),
    new Patch(uriTemplate: '/admin/media/{id}', inputFormats: ['json' => ['application/merge-patch+json']], uriVariables: ['id'], defaults: ['_action' => 'media.update', '_fresh_password' => false], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaAdminState::class),
    new Delete(uriTemplate: '/admin/media/{id}', uriVariables: ['id'], defaults: ['_action' => 'media.delete', '_fresh_password' => true], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaAdminState::class),
])]
final class MediaRecord
{
}
