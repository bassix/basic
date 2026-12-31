<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Contact\Presentation\Api\ContactAttachmentProcessor;

/**
 * The upload step of a contact request with attachments (#1027), `POST /api/contact/attachments`: one file and the form
 * token per call, answered with an opaque token that `POST /api/contact` names in `attachments`. The answer is the
 * documented contract; the processor reads the multipart body itself, so nothing is deserialized.
 */
#[ApiResource(shortName: 'ContactAttachment', operations: [new Post(
    uriTemplate: '/contact/attachments',
    inputFormats: ['multipart' => ['multipart/form-data']],
    status: 201,
    openapi: new Operation(
        responses: [
            '201' => new Response('The file passed every check and waits for the request that claims its token (at most 2 hours).'),
            '404' => new Response('This build-out does not accept attachments (`app.contact.attachments.enabled`); nothing is stored.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The file exceeds the size limit of the build-out; nothing is stored.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Refused with the problem `code` `token_invalid`, `token_expired` or `validation`; `validation` carries `violations` with `field` `file` and `code` `invalid` (type, content, empty file, a second file or too many files for this form).', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('The upload limit (20 per hour per client) or the global quota of unclaimed uploads is reached: `Retry-After` names the seconds to wait.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('The limiter store is unavailable; uploads fail closed. Or `storage_busy`: a backup holds the storage; nothing was kept, see `Retry-After`.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Uploads one attachment of a contact request.',
        description: 'Requires the exact site `Origin` and `X-Requested-With: XMLHttpRequest`. The checks run in a fixed order and the first hit answers: honeypot `hp` (a filled one is answered like a success and nothing is stored), form token (signature, purpose, expiry; the minimum time is checked by `POST /api/contact`), upload limit, size, type, quotas, content check. The file name is shown to the operator as escaped text only; it is never a path or a header.',
        requestBody: new RequestBody('One file and the form token of `GET /api/forms/token?form=contact`.', new \ArrayObject(['multipart/form-data' => ['schema' => ['type' => 'object', 'required' => ['file', 'ts0', 'ts', 'nonce', 'sig'], 'properties' => ['file' => ['type' => 'string', 'format' => 'binary'], 'hp' => ['type' => 'string', 'description' => 'Honeypot: must stay empty.'], 'ts0' => ['type' => 'integer'], 'ts' => ['type' => 'integer'], 'nonce' => ['type' => 'string', 'pattern' => '^[0-9a-f]{32}$'], 'sig' => ['type' => 'string', 'pattern' => '^[0-9a-f]{64}$']]]]]), true),
    ),
    read: false,
    deserialize: false,
    validate: false,
    processor: ContactAttachmentProcessor::class,
)])]
final readonly class ContactAttachmentUpload
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{32}$', 'description' => 'Opaque, single-use; the entry of `attachments` in `POST /api/contact`. Only its hash is stored.'])]
        public string $token,
        #[ApiProperty(required: true, openapiContext: ['description' => 'The file name as it will be shown (sanitized).'])]
        public string $name,
        #[ApiProperty(required: true)]
        public int $bytes,
    ) {
    }
}
