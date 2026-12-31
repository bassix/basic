<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\EditorState;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/contents/{id}', defaults: ['_action' => 'content.read'], stateless: false, provider: EditorState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorContent
{
    /** @param list<string> $blockTypes
     * @param list<array<string, mixed>> $languages
     * @param list<array<string, mixed>> $usedOn
     * @param list<array<string, mixed>> $blocks */
    public function __construct(public string $id, public int $version, public string $name, public string $type, public array $blockTypes, public bool $trashed, public array $languages, public array $usedOn, public int $usedOnCount, public ?string $updatedAt, public array $blocks, public int $usedOnMore = 0)
    {
    }
}
