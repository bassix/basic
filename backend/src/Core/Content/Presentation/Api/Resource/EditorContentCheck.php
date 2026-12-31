<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\ContentAdministrationState;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/contents/{id}/trash-check', defaults: ['_action' => 'content.read'], stateless: false, provider: ContentAdministrationState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorContentCheck
{
    /** @param list<array<string,mixed>> $usedOn */
    public function __construct(public string $id, public int $version, public int $usedOnCount, public array $usedOn)
    {
    }
}
