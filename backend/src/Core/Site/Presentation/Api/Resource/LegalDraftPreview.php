<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Presentation\Api\LegalAdminProvider;

/**
 * A stored revision, a draft included, rendered exactly like the public page (SR-07, `legal.read`): placeholder
 * allowlist, sanitizer, masked contacts. `bodyHtml` is sanitized HTML. The answer is `no-store` and nothing of it
 * reaches the public cache or the public API.
 */
#[ApiResource(shortName: 'LegalDraftPreview', operations: [new Get(
    uriTemplate: '/admin/legal/revisions/{id}/preview',
    uriVariables: ['id'],
    defaults: ['_action' => 'legal.read'],
    requirements: ['id' => '[^/]+'],
    stateless: false,
    openapi: new Operation(
        responses: [
            '404' => new Response('No such revision, or the operator or site data are not set up yet.'),
        ],
        summary: 'Renders a revision as the public page would show it.',
        parameters: [new Parameter('id', 'path', required: true, schema: ['type' => 'string'])],
    ),
    provider: LegalAdminProvider::class,
)])]
final readonly class LegalDraftPreview
{
    public function __construct(
        #[ApiProperty(required: true)]
        public string $id,
        #[ApiProperty(required: true, openapiContext: LegalRevisionView::KIND)]
        public string $kind,
        #[ApiProperty(required: true, openapiContext: LegalRevisionView::LOCALE)]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Page name of the public legal API.'])]
        public string $slug,
        #[ApiProperty(required: true)]
        public string $title,
        #[ApiProperty(required: true)]
        public string $bodyHtml,
        #[ApiProperty(required: true, openapiContext: ['format' => 'date-time'])]
        public string $updatedAt,
        #[ApiProperty(required: true, openapiContext: ['description' => 'A comment in the text has no end, so all its comments are visible on the page.'])]
        public bool $damagedComment,
    ) {
    }
}
