<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\PasswordChangeProcessor;

/**
 * The body of `POST /api/me/change-password` (R-32-33, R-95-31). The processor reads the raw JSON, so nothing is
 * deserialized or echoed; this class is the documented contract.
 */
#[ApiResource(shortName: 'PasswordChange', operations: [new Post(
    uriTemplate: '/me/change-password',
    defaults: ['_action' => 'me.password', '_fresh_password' => false],
    stateless: false,
    status: 204,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '204' => new Response('The password was changed: every other session of the account ends at its next request, this one continues with a new session id, unless it was signed out or ended while the change was on its way. A neutral notice goes to the account address in its language.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '401' => new Response('No valid session.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Nothing changed. `code` `validation` with one violation (`field` `newPassword`: `required`, `too_short`, `too_long`, `compromised`; `field` `currentPassword`: `invalid`), `password_check_unavailable` when the leaked-password service did not answer (send again later), or `invalid_request` for another member.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Changes the own password.',
        description: 'Checks the new password first (8 to 128 characters, not in known data breaches), then the current one.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: PasswordChangeProcessor::class,
)])]
final readonly class PasswordChange
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'password'])]
        public string $currentPassword,
        #[ApiProperty(required: true, openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $newPassword,
    ) {
    }
}
