<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use App\Core\Site\Presentation\Api\OperatorRuleMatrixProvider;

/**
 * `config/operator-rules.yaml` as JSON for the admin form (R-32-21): the form marks required fields and shows the
 * conditional ones with the same matrix the server checks on `PUT /api/admin/operator`.
 */
#[ApiResource(shortName: 'OperatorRules', operations: [new Get(
    uriTemplate: '/admin/operator/rules',
    defaults: ['_action' => 'operator.read'],
    stateless: false,
    openapi: new Operation(
        summary: 'Reads the validation matrix of the operator.',
        description: 'A rule applies when every key of `when` holds one of its values. Required are `required` plus the `require` of every applying rule; a field in `conditional` belongs to the record only while an applying rule requires or releases it. Public are only the fields of `released` and the `release` of applying rules, and only those the public view lists at all.',
    ),
    provider: OperatorRuleMatrixProvider::class,
)])]
final readonly class OperatorRuleMatrix
{
    private const array NAMES = ['type' => 'array', 'items' => ['type' => 'string']];
    private const array RULES = ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['when'], 'properties' => [
        'when'    => ['type' => 'object', 'additionalProperties' => false, 'properties' => ['legalForm' => self::NAMES, 'countryCode' => self::NAMES, 'offering' => self::NAMES]],
        'require' => self::NAMES,
        'release' => self::NAMES,
    ]]];

    /**
     * @param list<string>                                                                                   $legalForms
     * @param list<string>                                                                                   $offerings
     * @param list<string>                                                                                   $required
     * @param list<string>                                                                                   $released
     * @param list<string>                                                                                   $conditional
     * @param list<array{when: array<string, list<string>>, require?: list<string>, release?: list<string>}> $rules
     */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: self::NAMES)]
        public array $legalForms,
        #[ApiProperty(required: true, openapiContext: self::NAMES)]
        public array $offerings,
        #[ApiProperty(required: true, openapiContext: self::NAMES)]
        public array $required,
        #[ApiProperty(required: true, openapiContext: self::NAMES)]
        public array $released,
        #[ApiProperty(required: true, openapiContext: self::NAMES)]
        public array $conditional,
        #[ApiProperty(required: true, openapiContext: self::RULES)]
        public array $rules,
    ) {
    }
}
