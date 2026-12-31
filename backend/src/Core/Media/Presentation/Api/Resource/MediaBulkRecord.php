<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Media\Presentation\Api\MediaBulkItemsState;
use App\Core\Media\Presentation\Api\MediaBulkState;

#[ApiResource(operations: [
    // The processor checks media.update or media.delete according to the validated action.
    new Post(uriTemplate: '/admin/media/bulk', defaults: ['_action' => 'admin.access', '_fresh_password' => 'media_bulk'], stateless: false, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkState::class),
    // One request per action, at most 200 files, one result per file (#970); the route default is the permission.
    new Post(uriTemplate: '/admin/media/bulk-release', defaults: ['_action' => 'media.publish', '_bulk' => 'release', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
    new Post(uriTemplate: '/admin/media/bulk-move', defaults: ['_action' => 'media.update', '_bulk' => 'move', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
    // Names for files that have none, also for files that are public already (#2596); like the name field it needs media.update.
    new Post(uriTemplate: '/admin/media/bulk-name', defaults: ['_action' => 'media.update', '_bulk' => 'name', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
    new Post(uriTemplate: '/admin/media/bulk-trash', defaults: ['_action' => 'media.delete', '_bulk' => 'trash', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
    new Post(uriTemplate: '/admin/media/bulk-restore', defaults: ['_action' => 'media.delete', '_bulk' => 'restore', '_fresh_password' => false], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
    new Post(uriTemplate: '/admin/media/bulk-delete', defaults: ['_action' => 'media.delete', '_bulk' => 'delete', '_fresh_password' => true], stateless: false, status: 200, read: false, deserialize: false, validate: false, serialize: false, processor: MediaBulkItemsState::class),
])]
final class MediaBulkRecord
{
}
