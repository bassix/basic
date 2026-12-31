<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use App\Core\Site\Presentation\Api\LegalPageProvider;

#[ApiResource(operations: [new Get(
    uriTemplate: '/legal/{locale}/{slug}',
    uriVariables: ['locale', 'slug'],
    requirements: ['locale' => '[^/]+', 'slug' => '[^/]+'],
    cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true],
    openapi: new Operation(parameters: [
        new Parameter('locale', 'path', 'Language of the page; any other value is served in en, as is a page that does not exist in the language.', true, schema: ['type' => 'string']),
        new Parameter('slug', 'path', 'Page name, e.g. legal-notice or privacy. Unknown pages answer 404, as does terms while the setting legal.terms is off.', true, schema: ['type' => 'string', 'pattern' => '^[a-z0-9]+(-[a-z0-9]+)*$', 'maxLength' => 64]),
    ]),
    description: 'Legal page as sanitized HTML with the operator data filled in. Contacts are masked spans without values. Falls back to en.',
    normalizationContext: ['skip_null_values' => false],
    provider: LegalPageProvider::class,
)])]
final readonly class LegalPage
{
    public function __construct(
        #[ApiProperty(required: true)]
        public string $slug,
        #[ApiProperty(required: true, openapiContext: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
        #[ApiProperty(required: true)]
        public string $title,
        #[ApiProperty(required: true)]
        public string $bodyHtml,
        #[ApiProperty(required: true, openapiContext: ['type' => 'string', 'format' => 'date-time'])]
        public string $updatedAt,
    ) {
    }
}
