<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\Metadata\Put;
use App\Core\Content\Presentation\Api\EditorState;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/pages/{id}', defaults: ['_action' => 'page.read'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, provider: EditorState::class),
    new Post(uriTemplate: '/admin/pages', defaults: ['_action' => 'page.write', '_fresh_password' => false], stateless: false, status: 201, read: false, deserialize: false, validate: false, processor: EditorState::class),
    new Post(uriTemplate: '/admin/pages/{id}/copy', defaults: ['_action' => 'page.write', '_fresh_password' => false, '_page_action' => 'copy'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 201, read: false, deserialize: false, validate: false, processor: EditorState::class),
    new Put(uriTemplate: '/admin/pages/{id}', defaults: ['_action' => 'page.write', '_fresh_password' => false], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, read: false, deserialize: false, validate: false, processor: EditorState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPage
{
    /** @param list<array<string, mixed>> $translations
     * @param list<array<string, mixed>> $languages
     * @param list<array<string, mixed>> $contents
     * @param list<string> $members
     * @param list<string> $categoryIds
     * @param list<string> $tagIds */
    public function __construct(
        public string $id,
        public int $version,
        public string $publicationRevision,
        public string $type,
        public string $entryId,
        public string $root,
        public bool $home,
        public bool $trashed,
        public array $translations,
        public array $languages,
        public array $contents,
        public ?string $teaserMediaId,
        public ?string $publishedAt,
        public ?string $visibleFrom,
        public ?string $visibleUntil,
        public array $categoryIds,
        public array $tagIds,
        public ?string $listingType = null,
        public array $members = [],
        public bool $includeSubListings = true,
        public bool $hasDescendants = false,
        public bool $commentsOpen = true,
    ) {
    }
}
