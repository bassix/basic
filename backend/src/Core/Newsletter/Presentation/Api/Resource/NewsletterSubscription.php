<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Newsletter\Presentation\Api\NewsletterSubscribeProcessor;

/**
 * The body of the public `POST /api/newsletter/subscribe` (R-30-11): the address, the consent with the exact text the
 * visitor saw, the language of the form, the empty honeypot and the form token of `GET /api/forms/token?form=newsletter`.
 * The processor reads the raw JSON for the anti-spam steps; this class is the documented contract.
 */
#[ApiResource(shortName: 'NewsletterSubscription', operations: [new Post(
    uriTemplate: '/newsletter/subscribe',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('The sign-up was taken. A new address, a known one, a suppressed one, a filled honeypot, a form younger than 3 seconds and an exhausted limit all receive this identical answer, so nothing reveals whether an address is subscribed. A new address gets one confirmation mail; it stays `pending` until the link in it is confirmed.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '404' => new Response('The newsletter module or offer is unavailable: sending must be ready and a public list must exist. Refused before reading signup data; no subscriber, consent, membership, mail intent or delivery is created. Existing subscriber token actions remain available.', new \ArrayObject(self::PROBLEM)),
            '413' => new Response('The body exceeds 8 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '415' => new Response('The content type is not `application/json`.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Refused with the problem `code` `token_invalid`, `token_expired`, `unsupported_form`, `invalid_request` (another member) or `validation` with `violations` (`email`, `consent`, `consentText`, `name`; names always use the fixed code `invalid`, never the submitted value). None of them depends on whether the address is known.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked (fail closed).', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Signs an address up for the newsletter (double opt-in).',
        description: 'The steps run in a fixed order and the first hit answers: honeypot, form token (signature, purpose `newsletter`, expiry of 2 hours after `ts`, minimum time of 3 seconds after `ts0`), limits per client and per address, validation. Confirmation mails have a cooldown of 24 hours per address and a global budget, and never go to a suppressed address.',
    ),
    output: NewsletterReceipt::class,
    read: false,
    deserialize: false,
    validate: false,
    processor: NewsletterSubscribeProcessor::class,
)])]
final readonly class NewsletterSubscription
{
    public const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $email,
        #[ApiProperty(required: true, openapiContext: ['description' => 'Must be exactly `true`: the visitor ticked the consent.'])]
        public bool $consent,
        #[ApiProperty(required: true, openapiContext: ['maxLength' => 4000, 'description' => 'The consent text exactly as shown next to the checkbox; its hash is stored as the text version of the consent.'])]
        public string $consentText,
        #[ApiProperty(openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'description' => 'Language of the form and of the confirmation mail; an unsupported value falls back to the site default.'])]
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
        /** @var list<string> */
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid'], 'maxItems' => 20, 'description' => 'The ids of the public lists (`GET /api/newsletter/lists`) the visitor ticked; other ids are ignored. Nobody is selected for a list before the confirmation.'])]
        public array $lists = [],
        #[ApiProperty(required: false, openapiContext: ['type' => ['string', 'null'], 'maxLength' => 120, 'description' => 'Optional untrusted plain text name, trimmed and normalized to NFC before counting Unicode code points (maximum 120). Omitted, null, empty or space-only means no name. No controls, line separators, private/unassigned code points or format characters except U+200C/U+200D between letters or marks; at least one letter or digit. Wrong types and invalid names return validation with {field: name, code: invalid}. Stored only for a new address; public retries never clear or replace an existing name. Never returned or included in confirmation mail or consent evidence.'])]
        public ?string $name = null,
    ) {
    }
}
