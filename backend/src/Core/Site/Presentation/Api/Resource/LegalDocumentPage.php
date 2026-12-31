<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Site\Presentation\Api\LegalAdminProvider;

/**
 * Every legal document (imprint, privacy, terms) in every language with the published revision, the latest draft and
 * the last change (SR-07, `legal.read`). A document nobody published yet has no `published`: the file template of the
 * starter is its source.
 */
#[ApiResource(shortName: 'LegalDocumentPage', operations: [new Get(
    uriTemplate: '/admin/legal',
    defaults: ['_action' => 'legal.read'],
    stateless: false,
    openapi: new Operation(
        summary: 'Lists the legal documents per kind and language.',
        description: 'Three kinds times seven languages, ordered by kind and language. `published` and `draft` carry the revision without its body. Without either revision, `template` carries the Markdown source with unresolved placeholders, or null when no template exists in that language. No locale fallback or persistence. Responses are `no-store`.',
    ),
    provider: LegalAdminProvider::class,
)])]
final readonly class LegalDocumentPage
{
    /** @param list<array{kind: string, locale: string, published: ?LegalRevisionView, draft: ?LegalRevisionView, changedAt: ?string, template: ?string}> $items */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['kind', 'locale', 'published', 'draft', 'changedAt', 'template'], 'properties' => [
            'kind'      => LegalRevisionView::KIND,
            'locale'    => LegalRevisionView::LOCALE,
            'published' => ['oneOf' => [['$ref' => '#/components/schemas/LegalRevisionView'], ['type' => 'null']]],
            'draft'     => ['oneOf' => [['$ref' => '#/components/schemas/LegalRevisionView'], ['type' => 'null']]],
            'changedAt' => ['type' => 'string', 'format' => 'date-time', 'nullable' => true],
            'template'  => ['type' => 'string', 'nullable' => true],
        ]]])]
        public array $items,
    ) {
    }
}
