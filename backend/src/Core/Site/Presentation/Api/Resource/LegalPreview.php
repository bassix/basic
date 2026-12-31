<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Presentation\Api\LegalPreviewProcessor;

/**
 * Footer and legal notice of an unsaved operator draft (R-32-21): the draft passes the same allowlist mapper as
 * `GET /api/operator` and fills the placeholders of the legal notice, so no internal field can appear. Nothing is
 * stored; the answer is `no-store` like every admin response.
 */
#[ApiResource(shortName: 'LegalPreview', operations: [new Post(
    uriTemplate: '/admin/legal/preview',
    defaults: ['_action' => 'operator.read', '_fresh_password' => false],
    stateless: false,
    status: 200,
    openapi: new Operation(
        responses: [
            '200' => new Response('The public view of the draft and the rendered legal notice.'),
            '422' => new Response('Nothing rendered. `invalid_request` when the body is not `{locale, operator}` with an object as `operator` or the draft holds a member that is not a field; `validation` with `violations` for malformed values (as on `PUT /api/admin/operator`, without the required fields).'),
        ],
        summary: 'Renders footer data and legal notice for an unsaved operator draft.',
        requestBody: new RequestBody('`locale` (en, de, pl, fr, es, nl or it; any other value is served in en) and the draft `operator` in the shape of `OperatorAdmin`.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['locale', 'operator'], 'properties' => [
            'locale' => ['type' => 'string'], 'operator' => ['$ref' => '#/components/schemas/OperatorAdmin'],
        ]]]]), true),
    ),
    normalizationContext: ['skip_null_values' => false, 'preserve_empty_objects' => true],
    read: false,
    deserialize: false,
    validate: false,
    processor: LegalPreviewProcessor::class,
)])]
final readonly class LegalPreview
{
    /**
     * @param array<string, mixed>  $operator    the draft as `OperatorPublic`
     * @param array<string, string> $legalNotice the draft legal notice as `LegalPage`
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['$ref' => '#/components/schemas/OperatorPublic'])]
        public array $operator,
        #[ApiProperty(required: true, openapiContext: ['$ref' => '#/components/schemas/LegalPage'])]
        public array $legalNotice,
    ) {
    }
}
