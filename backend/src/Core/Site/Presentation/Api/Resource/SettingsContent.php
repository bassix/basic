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

/**
 * Area Content (R-32-22, R-95-19): the contact switches (the confirmation mail is off by default) and the legal switches.
 */
#[ApiResource(shortName: 'SettingsContent', operations: [
    new Get(
        uriTemplate: '/admin/settings/content',
        defaults: ['_action' => 'settings.content.read'],
        stateless: false,
        openapi: new Operation(responses: ['404' => new Response('The settings are not set up yet.')], summary: 'Reads the content settings.'),
        normalizationContext: ['skip_null_values' => false],
        provider: SettingsAdminState::class,
    ),
    new Patch(
        uriTemplate: '/admin/settings/content',
        inputFormats: ['json' => ['application/merge-patch+json']],
        defaults: ['_action' => 'settings.content.write', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
    new Put(
        uriTemplate: '/admin/settings/content',
        defaults: ['_action' => 'settings.content.write', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('The stored area.'),
                '400' => new Response('The body is not a JSON object.'),
                '413' => new Response('The body exceeds 32 KiB; nothing is read.'),
                '422' => new Response('Nothing stored. `invalid_request` for a member that is not a field of this area (another area\'s included); `validation` with `violations` (`field`: dotted path such as `contact.confirmation`, `legal.retentionDays`; `code`: `required`, `too_long` or `invalid`; `legal.terms` `invalid` when it is switched on without a terms document for the default language).'),
            ],
            summary: 'Replaces the content settings.',
            description: 'The switches are booleans; `legal.retentionDays` is an integer from 1 to 3650. `legal.termsAvailable` is read only. `blog.view` is list or grid; omission preserves the stored preference.',
            requestBody: new RequestBody('The complete area.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/SettingsContent']]]), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
])]
final readonly class SettingsContent
{
    private const array SWITCH = ['type' => 'boolean'];
    private const array CONTACT = ['type' => 'object', 'additionalProperties' => false, 'required' => ['confirmation', 'notifyOperator'], 'properties' => ['confirmation' => self::SWITCH, 'notifyOperator' => self::SWITCH]];
    private const array BLOG = ['type' => 'object', 'additionalProperties' => false, 'required' => ['view'], 'properties' => ['view' => ['type' => 'string', 'enum' => ['list', 'grid']]]];
    private const array LEGAL = ['type' => 'object', 'additionalProperties' => false, 'required' => ['terms', 'showTemplateNotice', 'retentionDays', 'termsAvailable'], 'properties' => [
        'terms'              => self::SWITCH,
        'showTemplateNotice' => self::SWITCH,
        'retentionDays'      => ['type' => 'integer', 'minimum' => 1, 'maximum' => 3650],
        'termsAvailable'     => ['type' => 'boolean', 'readOnly' => true, 'description' => 'A terms document exists for the default language; only then can `terms` be switched on. Never sent with PUT.'],
    ]];

    /**
     * @param array<string, bool>     $contact
     * @param array<string, bool|int> $legal
     * @param array{view: string}     $blog
     * @param array{
     *     enabled: bool,
     *     texts: array<string, string>,
     *     customPrivacy: bool,
     *     locales: list<string>,
     * } $cookieNotice
     * @param array<string, bool> $comments
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: self::CONTACT)]
        public array $contact,
        #[ApiProperty(required: true, openapiContext: self::LEGAL)]
        public array $legal,
        #[ApiProperty(required: false, openapiContext: self::BLOG)]
        public array $blog,
        #[ApiProperty(required: false, openapiContext: [
            'type'                 => 'object',
            'additionalProperties' => false,
            'properties'           => [
                'enabled'       => ['type' => 'boolean', 'default' => false],
                'texts'         => ['type' => 'object', 'additionalProperties' => ['type' => 'string', 'maxLength' => 400]],
                'customPrivacy' => ['type' => 'boolean', 'readOnly' => true],
                'locales'       => ['type' => 'array', 'items' => ['type' => 'string'], 'readOnly' => true],
            ],
        ])]
        public array $cookieNotice,
        #[ApiProperty(required: false, openapiContext: [
            'type'                 => 'object',
            'additionalProperties' => false,
            'properties'           => [
                'defaultOpen'    => self::SWITCH,
                'customersOnly'  => self::SWITCH,
                'notifyOperator' => self::SWITCH,
            ],
        ])]
        public array $comments = [],
    ) {
    }
}
