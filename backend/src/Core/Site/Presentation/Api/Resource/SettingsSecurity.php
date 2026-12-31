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
 * Area Security (R-32-22, R-95-18, R-34-40): anti-spam, budgets, remembered devices and usage counting; administrator only.
 * The next request reads saved choices. Usage confirmations save this section while preserving other unsaved edits.
 */
#[ApiResource(shortName: 'SettingsSecurity', operations: [
    new Get(
        uriTemplate: '/admin/settings/security',
        defaults: ['_action' => 'settings.security.read'],
        stateless: false,
        openapi: new Operation(responses: ['404' => new Response('The settings are not set up yet.')], summary: 'Reads the security settings.'),
        normalizationContext: ['skip_null_values' => false],
        provider: SettingsAdminState::class,
    ),
    new Patch(
        uriTemplate: '/admin/settings/security',
        inputFormats: ['json' => ['application/merge-patch+json']],
        defaults: ['_action' => 'settings.security.write', '_fresh_password' => true],
        stateless: false,
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
    new Put(
        uriTemplate: '/admin/settings/security',
        defaults: ['_action' => 'settings.security.write', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('The stored area.'),
                '400' => new Response('The body is not a JSON object.'),
                '413' => new Response('The body exceeds 32 KiB; nothing is read.'),
                '422' => new Response('Nothing stored. `invalid_request` for a member that is not a field of this area (another area\'s included); `validation` with `violations` (`field`: dotted path such as `antispam.challenge`, `antispam.spamWords.2`, `antispam.budgets.queueMax`; `code`: `required`, `too_long` or `invalid`).'),
            ],
            summary: 'Replaces the security settings.',
            description: '`challenge` is `off`, `contact` or `all`; at most 200 trimmed spam words, 1 to 100 characters, '
                . 'no duplicates ignoring case; budgets are integers from 1 to 1000000. Activation belongs to the Modules command; '
                . 'the compatibility enabled field may only echo the current module state. Turning privacy-signal respect off requires `confirmPrivacySignals: true`. '
                . 'Missing acknowledgement returns 422 validation, field = the acknowledgement member, '
                . 'code = confirmation_required; the entire area stays unchanged.',
            requestBody: new RequestBody('The complete area with acknowledgements for sensitive transitions.', new \ArrayObject([
                'application/json' => ['schema' => ['allOf' => [
                    ['$ref' => '#/components/schemas/SettingsSecurity'],
                    ['type' => 'object', 'properties' => [
                        'confirmUsage'          => ['type' => 'boolean', 'writeOnly' => true],
                        'confirmPrivacySignals' => ['type' => 'boolean', 'writeOnly' => true],
                    ]],
                ]]],
            ]), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: SettingsAdminState::class,
    ),
])]
final readonly class SettingsSecurity
{
    private const array BUDGET = ['type' => 'integer', 'minimum' => 1, 'maximum' => 1000000];
    private const array USAGE = [
        'type'                 => 'object',
        'additionalProperties' => false,
        'required'             => ['enabled', 'retentionDays', 'respectPrivacySignals'],
        'properties'           => [
            'enabled'               => ['type' => 'boolean'],
            'retentionDays'         => ['type' => 'integer', 'minimum' => 1, 'maximum' => 3650],
            'respectPrivacySignals' => ['type' => 'boolean'],
        ],
    ];
    private const array ANTISPAM = ['type' => 'object', 'additionalProperties' => false, 'required' => ['challenge', 'spamWords', 'budgets'], 'properties' => ['challenge' => ['type' => 'string', 'enum' => ['off', 'contact', 'all']], 'spamWords' => ['type' => 'array', 'maxItems' => 200, 'items' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 100]], 'budgets' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['intakePerHour', 'queueMax', 'mailsPerHour'], 'properties' => ['intakePerHour' => self::BUDGET, 'queueMax' => self::BUDGET, 'mailsPerHour' => self::BUDGET]]]];

    /**
     * @param array<string, mixed>                                                  $antispam
     * @param array{enabled: bool, retentionDays: int, respectPrivacySignals: bool} $usage
     * @param array{templates: array<string, string>, ownText: bool}                $usagePrivacy
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: self::ANTISPAM)]
        public array $antispam,
        #[ApiProperty(openapiContext: ['type' => 'integer', 'minimum' => 1, 'maximum' => 365, 'default' => 14])]
        public int $rememberDays = 14,
        #[ApiProperty(openapiContext: self::USAGE)]
        public array $usage = ['enabled' => false, 'retentionDays' => 400, 'respectPrivacySignals' => true],
        #[ApiProperty(writable: false, openapiContext: [
            'type'       => 'object',
            'readOnly'   => true,
            'properties' => [
                'templates' => ['type' => 'object', 'additionalProperties' => ['type' => 'string']],
                'ownText'   => ['type' => 'boolean'],
            ],
        ])]
        public array $usagePrivacy = ['templates' => [], 'ownText' => false],
    ) {
    }
}
