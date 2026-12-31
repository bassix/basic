<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Content\Presentation\Api\EditorState;

/** Browser-only edit probe for a v4 page, post or listing; no working fields leave the editor. */
#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/page-edit/page/{id}', defaults: ['_action' => 'page.write'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, provider: EditorState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class EditorPageEditAccess
{
    public function __construct(public bool $allowed = true, public ?string $entryId = null, public ?string $root = null)
    {
    }
}
