<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Parameter;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Presentation\Api\FormTokenProvider;

/** The signed form token of R-95-11, including admin `login` and website `account-login`. */
#[ApiResource(shortName: 'FormToken', operations: [new Get(
    uriTemplate: '/forms/token',
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: ['422' => new Response('Refused with the problem `code` invalid_request, unsupported_form or token_invalid; the input is not echoed.', new \ArrayObject(['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]]))],
        description: 'Issues a signed form token for `form=contact`, `comment`, `newsletter`, `login`, `account-login`, `forgot`, `reset` ' .
            'or `invite`; a token is valid only for its own form and expires 2 hours after `ts`. The token signature ' .
            'selects the entry at POST /api/login: login requires admin.access, account-login requires account.access. ' .
            'Credential refusals are ' .
            'uniform 401 invalid_credentials; each entry has independent budgets. The website entry ignores remember. ' .
            '`ts0` and `ts` are Unix seconds used only for expiry; `nonce` carries 128 bits from a CSPRNG. The old ' .
            '`ts0`, `ts`, `nonce` and `sig` together keep `ts0` while the signature is valid and `ts0` is at most 24 ' .
            'hours old. Responses are never cached.',
        parameters: [
            new Parameter('form', 'query', required: true, schema: ['type' => 'string', 'enum' => FormTokens::FORMS]),
            new Parameter('ts0', 'query', schema: ['type' => 'string', 'pattern' => '^[1-9][0-9]{0,15}$']),
            new Parameter('ts', 'query', schema: ['type' => 'string', 'pattern' => '^[1-9][0-9]{0,15}$']),
            new Parameter('nonce', 'query', schema: ['type' => 'string', 'pattern' => '^[0-9a-f]{32}$']),
            new Parameter('sig', 'query', schema: ['type' => 'string', 'pattern' => '^[0-9a-f]{64}$']),
        ],
    ),
    provider: FormTokenProvider::class,
)])]
final readonly class FormTokenResource
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['type' => 'integer', 'minimum' => 1, 'maximum' => 9_999_999_999_999_999, 'description' => 'Time of the first issuance: Unix seconds.'])]
        public int $ts0,
        #[ApiProperty(required: true, openapiContext: ['type' => 'integer', 'minimum' => 1, 'maximum' => 9_999_999_999_999_999, 'description' => 'Time of this issuance: Unix seconds.'])]
        public int $ts,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{32}$'])]
        public string $nonce,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{64}$'])]
        public string $sig,
    ) {
    }
}
