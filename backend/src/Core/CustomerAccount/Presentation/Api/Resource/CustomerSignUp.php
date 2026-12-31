<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\CustomerRegistrationProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A visitor asks for a customer account (plan 31, 6.1 and 8.1). The answer never tells whether an address is known. */
#[ApiResource(shortName: 'CustomerSignUp', operations: [new Post(
    uriTemplate: '/customer/register',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('The request was accepted. The same empty body and headers for every address and every registration mode.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member, `validation` with one violation per field.'),
            '429' => new Response('Five requests an hour of the client or three of the address are spent, with `Retry-After`.'),
            '503' => new Response('`store_unavailable`.'),
        ],
        summary: 'Asks for a customer account.',
        description: 'Nothing about a customer is created or changed before the link of the mail is used (`/api/customer/confirm`). What the mail says depends on the address; the answer does not. Form token of `GET /api/forms/token?form=register`.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: 'customer_register',
    processor: CustomerRegistrationProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerSignUp
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['maxLength' => 254])]
        public string $email,
        #[ApiProperty(description: 'The language of the mail; the first language of the site when it is left out.', required: false, openapiContext: ['enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
        #[ApiProperty(required: false, openapiContext: ['maxLength' => 100])]
        public ?string $firstName,
        #[ApiProperty(required: false, openapiContext: ['maxLength' => 100])]
        public ?string $lastName,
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
