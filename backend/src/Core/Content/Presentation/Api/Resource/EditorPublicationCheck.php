<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\PagePublicationState;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/pages/{id}/publication-check', defaults: ['_action' => 'page.read'], stateless: false, provider: PagePublicationState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPublicationCheck
{
    /** @param list<array<string,mixed>> $references
     * @param list<string> $releasableBy
     * @param list<array<string,mixed>> $sharedContents
     * @param list<array{code:string}> $blocked
     * @param list<array{contentId:string,version:int}> $contentVersions
     * @param array<string,string> $checkRevisions */
    public function __construct(public array $references, public bool $truncated, public array $releasableBy, public int $limit, public array $sharedContents, public array $blocked, public array $checkRevisions, public int $pageVersion, public array $contentVersions)
    {
    }
}
