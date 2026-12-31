<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Site\Presentation\Api\PageEditAccessProvider;

/** Browser-only permission probes; ActionGuard checks the write action before any item is read. */
#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/page-edit/content/{id}', uriVariables: ['id'], defaults: ['_action' => 'blog.write'], stateless: false, openapi: new Operation(summary: 'Check editing access to one content item. No content or account data; no-store. Requires blog.read and admin.access too.'), provider: PageEditAccessProvider::class),
    new Get(uriTemplate: '/admin/page-edit/section/{id}', uriVariables: ['id'], defaults: ['_action' => 'navigation.write'], stateless: false, openapi: new Operation(summary: 'Check editing access to one listing or Group and resolve its Structure selection. No-store; requires blog.read and admin.access too.'), provider: PageEditAccessProvider::class),
    new Get(uriTemplate: '/admin/page-edit/legal/{kind}/{locale}', uriVariables: ['kind', 'locale'], defaults: ['_action' => 'legal.write'], stateless: false, openapi: new Operation(summary: 'Check editing access to a legal document. No-store; requires legal.read and admin.access too.'), provider: PageEditAccessProvider::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class PageEditAccess
{
    public function __construct(public bool $allowed = true, public ?string $entryId = null, public ?string $root = null)
    {
    }
}
