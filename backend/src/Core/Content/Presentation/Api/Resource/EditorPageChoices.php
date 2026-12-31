<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\EditorState;

#[ApiResource(operations: [new Get(uriTemplate: '/admin/pages/choices', defaults: ['_action' => 'page.read'], stateless: false, provider: EditorState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPageChoices
{
    /** @param list<array<string,mixed>> $items
     * @param list<string> $pageTypes */
    public function __construct(
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
        public array $pageTypes = [],
        public bool $commentsDefaultOpen = true,
    ) {
    }
}
