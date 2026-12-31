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

/** All revisions of one document, newest first, without their bodies (SR-07, `legal.read`). */
#[ApiResource(shortName: 'LegalHistory', operations: [new Get(
    uriTemplate: '/admin/legal/{kind}/{locale}/revisions',
    uriVariables: ['kind', 'locale'],
    defaults: ['_action' => 'legal.read'],
    requirements: ['kind' => '[^/]+', 'locale' => '[^/]+'],
    stateless: false,
    openapi: new Operation(
        responses: ['404' => new Response('Unknown kind or language.')],
        summary: 'Lists the revisions of one legal document.',
        description: 'Responses are `no-store`.',
        parameters: [
            new Parameter('kind', 'path', required: true, schema: LegalRevisionView::KIND),
            new Parameter('locale', 'path', required: true, schema: LegalRevisionView::LOCALE),
        ],
    ),
    provider: LegalAdminProvider::class,
)])]
final readonly class LegalHistory
{
    /** @param list<LegalRevisionView> $items */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: LegalRevisionView::KIND)]
        public string $kind,
        #[ApiProperty(required: true, openapiContext: LegalRevisionView::LOCALE)]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/LegalRevisionView']])]
        public array $items,
    ) {
    }
}
