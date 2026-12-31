<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\Identity\Presentation\Api\RegistrationProcessor;

/** Public registration: only email, optional name, locale and form protection fields. Profiles are fixed by the domain factory. */
#[ApiResource(shortName: 'AccountRegistration', operations: [new Post(
    uriTemplate: '/account/register',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('The registration request was accepted. The same empty body for every address state.'),
            '400' => new Response('The body is not a JSON object.', new \ArrayObject(self::PROBLEM)),
            '409' => new Response('Registration is no longer open; nothing consumed.'),
            '413' => new Response('The body exceeds 4 KiB; nothing is read.', new \ArrayObject(self::PROBLEM)),
            '422' => new Response('Invalid form token, unknown member or invalid email, name or locale; nothing written.', new \ArrayObject(self::PROBLEM)),
            '429' => new Response('Client, address or registration mail budget exhausted; see Retry-After.', new \ArrayObject(self::PROBLEM)),
            '503' => new Response('`store_unavailable`: the limiter store is down; nothing is checked.', new \ArrayObject(self::PROBLEM)),
        ],
        summary: 'Registers a customer account or sends a neutral account notice.',
        description: 'Form token of purpose `register` (`GET /api/forms/token?form=register`), same-origin JSON only.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: 'account_register',
    processor: RegistrationProcessor::class,
)])]
final readonly class AccountRegistration
{
    private const array PROBLEM = ['application/problem+json' => ['schema' => ['$ref' => '#/components/schemas/Error']]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $email,
        #[ApiProperty(required: true, openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
        #[ApiProperty(required: false, openapiContext: ['maxLength' => 100])]
        public ?string $name,
        #[ApiProperty(description: 'Honeypot, must be empty.', required: true)]
        public string $hp,
        #[ApiProperty(required: true)]
        public int $ts0,
        #[ApiProperty(required: true)]
        public int $ts,
        #[ApiProperty(required: true)]
        public string $nonce,
        #[ApiProperty(required: true)]
        public string $sig,
    ) {
    }
}
