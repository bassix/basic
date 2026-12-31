<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Contact\Presentation\Api\ContactRequestProcessor;

/**
 * A visitor's request for `POST /api/contact` (R-31-02): the fields, the optional acknowledgement, the language of the form, the empty
 * honeypot `hp` and the form token of `GET /api/forms/token?form=contact` (`ts0`, `ts`, `nonce`, `sig`). The processor
 * reads the body as raw JSON for the anti-spam chain; this class is the documented contract.
 */
#[ApiResource(shortName: 'ContactRequest', operations: [new Post(
    uriTemplate: '/contact',
    status: 202,
    openapi: new Operation(
        responses: [
            '202' => new Response('The request was taken. Stored requests, quietly discarded submissions (filled honeypot, form younger than 3 seconds, the same client and content again within 60 seconds) and requests quarantined as spam receive this identical answer.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 64 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '415' => new Response('The content type is not `application/json`; nothing is stored.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Refused with the problem `code` `token_invalid`, `unsupported_form`, `token_expired`, `challenge` or `validation`; `validation` carries `violations`, each with `field` and `code` (`required`, `too_short`, `too_long`, `invalid`; the field `attachments` when an upload token is not usable). An invalid token is reported before the fields are validated. No input is echoed.', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('A rate limit (5 per hour per client, 3 per hour per e-mail address) or a global budget is reached: `Retry-After` names the seconds to wait, the `code` is `rate_limited`. Limits are checked before the fields.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('The database or the store of the limits is away for a moment. Nothing is stored; `Retry-After` says when the same request may be sent again.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Submits a contact request.',
        description: 'Only `application/json` is accepted. The checks run in a fixed order and the first hit answers: honeypot, form token (signature, purpose, expiry of 2 hours after `ts`, minimum time of 3 seconds after `ts0`), rate limits and global budgets, double POST, field validation, content heuristic, challenge. The 202 answer is identical whether the request was stored, quietly discarded or quarantined as spam.',
    ),
    output: ContactReceipt::class,
    read: false,
    deserialize: false,
    validate: false,
    processor: ContactRequestProcessor::class,
)])]
final readonly class ContactSubmission
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    /** @param array<string, mixed>|null $extra */
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 2, 'maxLength' => 100])]
        public string $name,
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254, 'description' => 'The visitor address; it becomes the Reply-To of the operator notification and nothing else.'])]
        public string $email,
        #[ApiProperty(openapiContext: ['maxLength' => 150])]
        public ?string $subject,
        #[ApiProperty(required: true, openapiContext: ['minLength' => 10, 'maxLength' => 5000])]
        public string $message,
        #[ApiProperty(required: false, openapiContext: ['description' => 'Legacy acknowledgement field: must be exactly `true` only when site.contact.requireAcknowledgement is true; ignored otherwise. Never stored.'])]
        public bool $consent,
        #[ApiProperty(openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'description' => 'Language of the form; an unsupported value falls back to the site default.'])]
        public string $locale,
        #[ApiProperty(openapiContext: ['description' => 'Honeypot: must stay empty.'])]
        public string $hp,
        #[ApiProperty(required: true, openapiContext: ['type' => 'integer', 'description' => '`ts0` of the form token (Unix seconds).'])]
        public int $ts0,
        #[ApiProperty(required: true, openapiContext: ['type' => 'integer', 'description' => '`ts` of the form token (Unix seconds).'])]
        public int $ts,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{32}$'])]
        public string $nonce,
        #[ApiProperty(required: true, openapiContext: ['pattern' => '^[0-9a-f]{64}$'])]
        public string $sig,
        #[ApiProperty(openapiContext: ['type' => 'object', 'description' => 'Fields of the registered form extensions; undeclared keys are dropped.'])]
        public ?array $extra = null,
        #[ApiProperty(openapiContext: ['description' => 'Solution of the challenge while `antispam.challenge` is active.'])]
        public ?string $challenge = null,
        /** @var list<string>|null $attachments */
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'string', 'pattern' => '^[0-9a-f]{32}$'], 'maxItems' => 10, 'description' => 'Upload tokens of `POST /api/contact/attachments`, only while the build-out accepts attachments. Each token works once, for the form session that uploaded it, for 2 hours; any other token refuses the request with the violation `attachments`, `invalid`.'])]
        public ?array $attachments = null,
    ) {
    }
}
