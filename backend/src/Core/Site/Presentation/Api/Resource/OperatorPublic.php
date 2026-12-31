<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Site\Presentation\Api\OperatorProvider;

/** Positive field list of the public operator view: a new `Operator` field is not public until it is added here and in the mapper. */
#[ApiResource(operations: [new Get(
    uriTemplate: '/operator',
    cacheHeaders: ['public' => true, 'max_age' => 60, 'etag' => true],
    description: 'Public operator data. Contact values travel encoded as `contacts.<kind> = { kind, parts[] }` (each part reversed and Base64-encoded; a client decodes by Base64-decoding every part, reversing its characters and joining them) and only for the kinds the operator has made public. Masking is a hurdle against pattern scrapers, not a secret. The website is a plain HTTPS URL. The optional developer credit is null without a company; its phone and email use the same masked contact encoding, or null when empty.',
    normalizationContext: ['skip_null_values' => false, 'preserve_empty_objects' => true],
    provider: OperatorProvider::class,
)])]
final readonly class OperatorPublic
{
    private const array TEXT = ['type' => ['string', 'null']];
    private const array STRING = ['type' => 'string'];
    private const array ADDRESS = ['type' => 'object', 'additionalProperties' => false, 'required' => ['street', 'houseNumber', 'addressSuffix', 'postalCode', 'city', 'region', 'countryCode'], 'properties' => [
        'street' => self::STRING, 'houseNumber' => self::STRING, 'addressSuffix' => self::TEXT, 'postalCode' => self::STRING, 'city' => self::STRING, 'region' => self::TEXT, 'countryCode' => self::STRING,
    ]];

    /** `MaskedContact` (R-95-05a): the value cut into chunks of four characters, each reversed and Base64-encoded. */
    private const array MASKED = ['type' => 'object', 'additionalProperties' => false, 'required' => ['kind', 'parts'], 'properties' => [
        'kind' => ['type' => 'string', 'enum' => ['email', 'phone', 'mobile', 'whatsapp', 'fax']], 'parts' => ['type' => 'array', 'items' => ['type' => 'string']],
    ]];
    private const array CONTACTS = ['type' => 'object', 'additionalProperties' => false, 'description' => 'Only the contact kinds the operator has made public are present.', 'properties' => [
        'email' => self::MASKED, 'phone' => self::MASKED, 'mobile' => self::MASKED, 'whatsapp' => self::MASKED, 'fax' => self::MASKED,
    ]];
    private const array DETAILS = ['type' => 'object', 'additionalProperties' => false, 'required' => [
        'registerCourt', 'registerNumber', 'vatId', 'economicId', 'supervisoryAuthority', 'professionalInfo', 'dpoName', 'responsibleAddress', 'hostingProvider', 'hostingCountry',
    ], 'properties' => [
        'registerCourt'    => self::TEXT, 'registerNumber' => self::TEXT, 'vatId' => self::TEXT, 'economicId' => self::TEXT, 'supervisoryAuthority' => self::TEXT,
        'professionalInfo' => self::TEXT, 'dpoName' => self::TEXT, 'responsibleAddress' => self::TEXT, 'hostingProvider' => self::STRING, 'hostingCountry' => self::STRING,
    ]];
    private const array DEVELOPER = ['type' => ['object', 'null'], 'additionalProperties' => false, 'required' => ['company', 'street', 'postalCode', 'city', 'countryCode', 'phone', 'email', 'url'], 'properties' => [
        'company' => self::STRING, 'street' => self::TEXT, 'postalCode' => self::TEXT, 'city' => self::TEXT, 'countryCode' => self::TEXT,
        'phone'   => [...self::MASKED, 'type' => ['object', 'null'], 'properties' => [...self::MASKED['properties'], 'kind' => ['type' => 'string', 'enum' => ['phone']]]], 'email' => [...self::MASKED, 'type' => ['object', 'null'], 'properties' => [...self::MASKED['properties'], 'kind' => ['type' => 'string', 'enum' => ['email']]]], 'url' => self::TEXT,
    ]];

    /**
     * @param list<string>                                                             $representatives
     * @param array<string, ?string>                                                   $address
     * @param \ArrayObject<string, array{kind: string, parts: list<string>}>           $contacts        an object even when empty (`{}`, not `[]`)
     * @param array<string, ?string>                                                   $details
     * @param array<string, string|array{kind: string, parts: list<string>}|null>|null $developer       masked business contacts
     */
    public function __construct(
        #[ApiProperty(required: true)]
        public string $legalName,
        #[ApiProperty(required: true, openapiContext: self::TEXT)]
        public ?string $tradeName,
        #[ApiProperty(required: true)]
        public string $legalForm,
        #[ApiProperty(required: true, openapiContext: self::TEXT)]
        public ?string $owner,
        #[ApiProperty(required: true, openapiContext: ['type' => 'array', 'items' => ['type' => 'string']])]
        public array $representatives,
        #[ApiProperty(required: true, openapiContext: self::TEXT)]
        public ?string $contactPerson,
        #[ApiProperty(required: true, openapiContext: self::TEXT)]
        public ?string $responsiblePerson,
        #[ApiProperty(required: true, openapiContext: self::ADDRESS)]
        public array $address,
        #[ApiProperty(required: true, openapiContext: self::CONTACTS)]
        public \ArrayObject $contacts,
        #[ApiProperty(required: true, openapiContext: ['type' => ['string', 'null'], 'format' => 'uri', 'pattern' => '^https://', 'maxLength' => 255])]
        public ?string $website,
        #[ApiProperty(required: true, openapiContext: self::DETAILS)]
        public array $details,
        #[ApiProperty(required: true, openapiContext: self::DEVELOPER)]
        public ?array $developer = null,
    ) {
    }
}
