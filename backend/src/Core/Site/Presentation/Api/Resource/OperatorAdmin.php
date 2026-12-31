<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Put;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Site\Presentation\Api\OperatorAdminState;

/**
 * Every operator field for the admin (92 "Data contract Site", R-32-21): internal recipients and mail transport
 * included, therefore `ROLE_ADMIN` only (`operator.read`, `operator.write`) and never cached. `PUT` replaces the whole
 * record after the check against `config/operator-rules.yaml`; nothing is stored on a refusal.
 */
#[ApiResource(shortName: 'OperatorAdmin', operations: [
    new Get(
        uriTemplate: '/admin/operator',
        defaults: ['_action' => 'operator.read'],
        stateless: false,
        openapi: new Operation(responses: ['404' => new Response('No operator is set up yet.')], summary: 'Reads the complete operator record.'),
        normalizationContext: ['skip_null_values' => false],
        provider: OperatorAdminState::class,
    ),
    new Put(
        uriTemplate: '/admin/operator',
        defaults: ['_action' => 'operator.write', '_fresh_password' => true],
        stateless: false,
        openapi: new Operation(
            responses: [
                '200' => new Response('The stored record.'),
                '400' => new Response('The body is not a JSON object.'),
                '413' => new Response('The body exceeds 32 KiB; nothing is read.'),
                '422' => new Response('Nothing stored. `invalid_request` for a member that is not a field; `validation` with `violations` (`field`: dotted path such as `registerCourt`, `owner.name`, `representatives.1.name`, `contactRecipients.0`; `code`: `required`, `too_long` or `invalid`).'),
            ],
            summary: 'Replaces the complete operator record.',
            description: 'Text is trimmed and blank text stored as null. Required are the fields of `required` plus the `require` of every applying rule of `GET /api/admin/operator/rules`; a conditional field that no applying rule requires or releases is stored empty. Country codes are ISO 3166-1 alpha-2 (stored upper case), `website` an https URL, addresses single e-mail addresses without CR or LF. Developer fields are optional independently; developerUrl is HTTPS only. Developer phone and e-mail are masked in the public view.',
            requestBody: new RequestBody('The complete record; a missing member counts as empty.', new \ArrayObject(['application/json' => ['schema' => ['$ref' => '#/components/schemas/OperatorAdmin']]]), true),
        ),
        normalizationContext: ['skip_null_values' => false],
        read: false,
        deserialize: false,
        validate: false,
        processor: OperatorAdminState::class,
    ),
])]
final readonly class OperatorAdmin
{
    public const array PERSON = ['type' => 'object', 'additionalProperties' => false, 'required' => ['name'], 'properties' => [
        'name' => ['type' => 'string', 'maxLength' => 255], 'address' => ['type' => 'string', 'maxLength' => 255], 'email' => ['type' => 'string', 'format' => 'email'], 'phone' => ['type' => 'string', 'maxLength' => 64],
    ]];
    public const array ROLE = ['oneOf' => [self::PERSON, ['type' => 'object', 'additionalProperties' => false, 'required' => ['sameAs'], 'properties' => ['sameAs' => ['type' => 'string', 'enum' => ['owner']]]]]];
    private const array OPTIONAL_ROLE = ['oneOf' => [...self::ROLE['oneOf'], ['type' => 'null']]];
    private const array ADDRESSES = ['type' => 'array', 'maxItems' => 20, 'items' => ['type' => 'string', 'format' => 'email']];
    private const array COUNTRY = ['type' => 'string', 'pattern' => '^[A-Z]{2}$'];

    /**
     * @param array<string, string>       $owner
     * @param list<array<string, string>> $representatives
     * @param array<string, string>       $contactPerson
     * @param array<string, string>|null  $responsiblePerson
     * @param list<string>                $contactRecipients
     * @param list<string>                $systemRecipients
     * @param list<string>                $moderationRecipients
     */
    public function __construct(
        public string $legalName,
        public ?string $tradeName,
        public string $legalForm,
        public string $offering,
        #[ApiProperty(openapiContext: self::PERSON)]
        public array $owner,
        #[ApiProperty(openapiContext: ['type' => 'array', 'maxItems' => 20, 'items' => self::ROLE])]
        public array $representatives,
        #[ApiProperty(openapiContext: self::ROLE)]
        public array $contactPerson,
        #[ApiProperty(openapiContext: self::OPTIONAL_ROLE)]
        public ?array $responsiblePerson,
        public string $street,
        public string $houseNumber,
        public ?string $addressSuffix,
        public string $postalCode,
        public string $city,
        public ?string $region,
        #[ApiProperty(openapiContext: self::COUNTRY)]
        public string $countryCode,
        public string $publicEmail,
        public string $publicPhone,
        public ?string $mobile,
        public ?string $whatsapp,
        public ?string $fax,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'format' => 'uri', 'pattern' => '^https://', 'maxLength' => 255])]
        public ?string $website,
        #[ApiProperty(openapiContext: self::ADDRESSES)]
        public array $contactRecipients,
        #[ApiProperty(openapiContext: self::ADDRESSES)]
        public array $systemRecipients,
        #[ApiProperty(openapiContext: self::ADDRESSES)]
        public array $moderationRecipients,
        public string $fromAddress,
        public string $bounceAddress,
        public string $publicReplyAddress,
        public ?string $registerCourt,
        public ?string $registerNumber,
        public ?string $vatId,
        public ?string $economicId,
        public ?string $supervisoryAuthority,
        public ?string $professionalInfo,
        public ?string $dpoName,
        public ?string $dpoEmail,
        public ?string $responsibleAddress,
        public string $hostingProvider,
        #[ApiProperty(openapiContext: self::COUNTRY)]
        public string $hostingCountry,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'maxLength' => 255])]
        public ?string $developerCompany = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'maxLength' => 255])]
        public ?string $developerStreet = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'maxLength' => 32])]
        public ?string $developerPostalCode = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'maxLength' => 255])]
        public ?string $developerCity = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'pattern' => '^[A-Z]{2}$'])]
        public ?string $developerCountryCode = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'maxLength' => 64])]
        public ?string $developerPhone = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'format' => 'email', 'maxLength' => 254])]
        public ?string $developerEmail = null,
        #[ApiProperty(openapiContext: ['type' => ['string', 'null'], 'format' => 'uri', 'pattern' => '^https://', 'maxLength' => 255])]
        public ?string $developerUrl = null,
    ) {
    }
}
