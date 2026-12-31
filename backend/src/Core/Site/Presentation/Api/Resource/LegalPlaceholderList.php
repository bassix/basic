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
 * The approved public placeholders with their current public values (SR-07, `legal.read`). Nothing of the private
 * operator record is listed; contact placeholders carry no value (`masked`). Values are plain text: show them as text.
 */
#[ApiResource(shortName: 'LegalPlaceholderList', operations: [new Get(
    uriTemplate: '/admin/legal/placeholders',
    defaults: ['_action' => 'legal.read'],
    stateless: false,
    openapi: new Operation(
        responses: ['404' => new Response('The operator or site data are not set up yet.')],
        summary: 'Lists the placeholders an editor may use in a legal text.',
        description: 'Use a key as `{{key}}`. Any other key renders empty. Responses are `no-store`.',
        parameters: [new Parameter('locale', 'query', 'Language of the values (legal form and country names); any other value is served in en.', false, schema: LegalRevisionView::LOCALE)],
    ),
    provider: LegalAdminProvider::class,
)])]
final readonly class LegalPlaceholderList
{
    /** @param list<array{key: string, value: ?string, masked: bool}> $items */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: LegalRevisionView::LOCALE)]
        public string $locale,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['key', 'value', 'masked'], 'properties' => [
            'key' => ['type' => 'string'], 'value' => ['type' => 'string', 'nullable' => true], 'masked' => ['type' => 'boolean'],
        ]]])]
        public array $items,
    ) {
    }
}
