<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Presentation\Api\SettingsAdminState;
use Symfony\Component\Serializer\Attribute\Context;

/**
 * Area Identity (R-32-22): site name, languages, the design foundations that `GET /api/site` publishes as `theme`
 * (R-93-07) and the account entry of the website header that it publishes as `account.headerLink` (R-91-05).
 */
#[ApiResource(shortName: 'SettingsIdentity', operations: [
    new Get(
        uriTemplate: '/admin/settings/identity',
        defaults: ['_action' => 'settings.identity.read'],
        stateless: false,
        openapi: new Operation(responses: ['404' => new Response('The settings are not set up yet.')], summary: 'Reads the identity settings.'),
        normalizationContext: ['skip_null_values' => false],
        provider: SettingsAdminState::class,
    ),
    new Patch(
        uriTemplate: '/admin/settings/identity',
        inputFormats: ['json' => ['application/merge-patch+json']],
        defaults: ['_action' => 'settings.identity.write', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
    new Put(
        uriTemplate: '/admin/settings/identity',
        defaults: ['_action' => 'settings.identity.write', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('The stored area.'),
                '400' => new Response('The body is not a JSON object.'),
                '413' => new Response('The body exceeds 32 KiB; nothing is read.'),
                '422' => new Response('Nothing stored. `invalid_request` for a member that is not a field of this area (another area\'s included); `validation` with `violations` (`field`: dotted path such as `siteName`, `locales`, `theme.seeds.primary`, `accountHeaderLink`; `code`: `required`, `too_long` or `invalid`).'),
            ],
            summary: 'Replaces the identity settings.',
            description: 'The site name is trimmed (1 to 100 characters, no control characters); `locales` is a subset of the seven languages and contains `defaultLocale`; a seed is `#rrggbb` (stored lower case) or null; `fontPreset` is `system`, `serif` or null (the font of the token file); `accountHeaderLink` is a boolean, and a body without it keeps the stored value.',
            requestBody: new RequestBody('The complete area.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/SettingsIdentity']]]), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
])]
final readonly class SettingsIdentity
{
    private const array SEED = ['type' => ['string', 'null'], 'pattern' => '^#[0-9a-fA-F]{6}$'];
    private const array LOCALE = ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']];
    private const array THEME = ['type' => 'object', 'additionalProperties' => false, 'required' => ['seeds', 'fontPreset'], 'properties' => ['seeds' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['primary', 'secondary', 'tertiary'], 'properties' => ['primary' => self::SEED, 'secondary' => self::SEED, 'tertiary' => self::SEED]], 'fontPreset' => ['type' => ['string', 'null'], 'enum' => ['system', 'serif', null]]]];

    /**
     * @param list<string>         $locales
     * @param array<string, mixed> $theme
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'string', 'minLength' => 1, 'maxLength' => 100])]
        public string $siteName,
        #[ApiProperty(required: true, openapiContext: self::LOCALE)]
        public string $defaultLocale,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'minItems' => 1, 'items' => self::LOCALE])]
        public array $locales,
        #[ApiProperty(required: true, openapiContext: self::THEME)]
        public array $theme,
        #[ApiProperty(description: 'Shows the account entry in the website header. Always in a response; a request may leave it out.', required: false, openapiContext: ['type' => 'boolean'])]
        public bool $accountHeaderLink,
        #[ApiProperty(
            description: 'Present and writable only while customers is active.',
            required: false,
            openapiContext: [
                'type' => 'string',
                'enum' => [
                    'open',
                    'invitation',
                    'off',
                ],
            ]
        )]
        #[Context(normalizationContext: ['skip_null_values' => true])]
        public ?string $registration = null,
        #[ApiProperty(description: 'Declared public image key used when a page has no head image. Omitted PUT member preserves it; null clears it.', required: false, openapiContext: ['type' => ['string', 'null'], 'pattern' => '^[a-z0-9][a-z0-9_-]{0,99}$', 'maxLength' => 100])]
        public ?string $defaultShareImage = null,
    ) {
    }
}
