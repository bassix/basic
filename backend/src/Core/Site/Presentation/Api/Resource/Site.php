<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Site\Presentation\Api\SiteProvider;

#[ApiResource(operations: [new Get(
    uriTemplate: '/site',
    // revalidated on every use (R-23-32, revised for #510): the terms switch must take effect on the next request; an
    // unchanged answer still costs only a 304 thanks to the ETag
    cacheHeaders: ['public' => true, 'no_cache' => true, 'etag' => true],
    description: 'Site name, locales, IANA timezone, theme seeds, public legal switches, the account header entry and blog list/grid preference. Language independent; revalidated with ETag so a changed setting is served on the next request.',
    normalizationContext: ['skip_null_values' => false],
    provider: SiteProvider::class,
)])]
final readonly class Site
{
    private const array COLOR = ['type' => ['string', 'null'], 'pattern' => '^#[0-9a-fA-F]{6}$'];
    private const array THEME = ['type' => 'object', 'additionalProperties' => false, 'required' => ['seeds', 'fontPreset'], 'properties' => [
        'seeds'      => ['type' => 'object', 'additionalProperties' => false, 'required' => ['primary', 'secondary', 'tertiary'], 'properties' => ['primary' => self::COLOR, 'secondary' => self::COLOR, 'tertiary' => self::COLOR]],
        'fontPreset' => ['type' => ['string', 'null']],
    ]];
    private const array LEGAL = ['type' => 'object', 'additionalProperties' => false, 'required' => ['templateNotice', 'terms'], 'properties' => [
        'templateNotice' => ['type' => 'boolean'],
        'terms'          => ['type' => 'boolean', 'description' => 'The terms page is switched on (`legal.terms`): the website links and serves it.'],
    ]];
    private const array ACCOUNT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['headerLink'], 'properties' => [
        'headerLink'   => ['type' => 'boolean'],
        'registration' => ['type' => 'string', 'enum' => ['open', 'invitation', 'off'], 'description' => 'Registration policy independent of Customers.'],
    ]];
    private const array BLOG = ['type' => 'object', 'additionalProperties' => false, 'required' => ['view', 'origin', 'paths'], 'properties' => [
        'view'   => ['type' => 'string', 'enum' => ['list', 'grid']],
        'origin' => ['type' => ['string', 'null'], 'format' => 'uri', 'description' => 'Configured public scheme, host and port for blog SEO; never derived from request headers.'],
        'paths'  => ['type' => 'object', 'additionalProperties' => ['type' => 'string'], 'description' => 'Public path (with language prefix) of the first published Blog listing in menu order, per language; empty without one and while Blog is off.'],
    ]];

    private const array HOME = ['type' => 'object', 'additionalProperties' => false, 'required' => ['paths', 'starter'], 'properties' => [
        'modules' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['id', 'state'], 'properties' => [
            'id'           => ['type' => 'string'],
            'state'        => ['type' => 'string', 'enum' => ['on', 'off', 'unavailable']],
            'prerequisite' => ['type' => 'string'],
        ]]],
        'paths'   => ['type' => 'object', 'additionalProperties' => ['type' => 'string'], 'description' => 'Public path (without language prefix) of the Page that answers the start address, per language; empty while the starter start page is used.'],
        'starter' => ['type' => 'boolean', 'description' => 'The home is still what the base seed wrote (v4: the seeded home Page, untouched) or none is designated (v3). The plain starter shows its presentation page only then.'],
    ]];

    private const array INSIGHTS = ['type' => 'object', 'additionalProperties' => false, 'required' => ['enabled'], 'properties' => [
        'enabled'               => ['type' => 'boolean', 'description' => 'The saved Security setting enables visit counting; off by default.'],
        'respectPrivacySignals' => ['type' => 'boolean'],
    ]];

    /**
     * @param array{requireAcknowledgement: bool}                                                               $contact
     * @param list<string>                                                                                      $modules
     * @param list<string>                                                                                      $locales
     * @param array{seeds: array{primary: ?string, secondary: ?string, tertiary: ?string}, fontPreset: ?string} $theme
     * @param array{templateNotice: bool, terms: bool}                                                          $legal
     * @param array{headerLink: bool, registration?: string}                                                    $account
     * @param array{view: string, origin: ?string, paths: array<string, string>}                                $blog
     * @param array{
     *     paths: array<string, string>,
     *     starter: bool,
     *     modules?: list<array{id: string, state: 'on'|'off'|'unavailable', prerequisite?: string}>,
     * } $home
     * @param array{enabled: bool, respectPrivacySignals: bool} $insights
     * @param array{
     *     enabled: bool,
     *     version: string,
     *     texts: array<string, string>,
     * } $cookieNotice
     */
    public function __construct(
        #[ApiProperty(required: true)]
        public string $siteName,
        #[ApiProperty(required: true)]
        public string $defaultLocale,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']]])]
        public array $locales,
        #[ApiProperty(description: 'IANA timezone used to display UTC timestamps (Settings.timezone).', required: true, example: 'Europe/Berlin')]
        public string $timezone,
        #[ApiProperty(required: true, openapiContext: self::THEME)]
        public array $theme,
        #[ApiProperty(required: true, openapiContext: self::LEGAL)]
        public array $legal,
        #[ApiProperty(required: true, openapiContext: self::ACCOUNT)]
        public array $account,
        #[ApiProperty(required: true, openapiContext: self::BLOG)]
        public array $blog,
        #[ApiProperty(required: true, openapiContext: self::HOME)]
        public array $home = ['paths' => [], 'starter' => true],
        #[ApiProperty(required: true, openapiContext: self::INSIGHTS)]
        public array $insights = ['enabled' => false, 'respectPrivacySignals' => true],
        #[ApiProperty(
            description: 'Active modules needed by the website; no configuration or admin-only modules.',
            required: true,
            openapiContext: [
                'type'  => 'array',
                'items' => ['type' => 'string'],
            ]
        )]
        public array $modules = [],
        #[ApiProperty(description: 'Present only when the build-time app.content_model switch selects v4; omitted by v3.', required: false, openapiContext: ['type' => 'string', 'enum' => ['v3', 'v4']])]
        public string $contentModel = 'v3',
        #[ApiProperty(required: true, openapiContext: [
            'type'                 => 'object',
            'additionalProperties' => false,
            'required'             => ['enabled', 'version', 'texts'],
            'properties'           => [
                'enabled' => ['type' => 'boolean'],
                'version' => ['type' => 'string'],
                'texts'   => ['type' => 'object', 'additionalProperties' => ['type' => 'string', 'maxLength' => 400]],
            ],
        ])]
        public array $cookieNotice = ['enabled' => false, 'version' => '', 'texts' => []],
        #[ApiProperty(required: true, openapiContext: [
            'type'                 => 'object',
            'additionalProperties' => false,
            'required'             => ['requireAcknowledgement'],
            'properties'           => ['requireAcknowledgement' => ['type' => 'boolean', 'description' => 'Whether contact submissions require explicit acknowledgement of the privacy notice.']],
        ])]
        public array $contact = ['requireAcknowledgement' => false],
        #[ApiProperty(description: 'Declared public image key used when a page has no head image; null when unconfigured.', required: true, openapiContext: ['type' => ['string', 'null'], 'pattern' => '^[a-z0-9][a-z0-9_-]{0,99}$', 'maxLength' => 100])]
        public ?string $defaultShareImage = null,
    ) {
    }
}
