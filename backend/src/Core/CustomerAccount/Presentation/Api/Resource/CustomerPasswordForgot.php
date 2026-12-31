<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\CustomerCredentialProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A customer asks for a reset link (plan 31, 6.1, R-31-56). The answer never tells whether an address is known. */
#[ApiResource(shortName: 'CustomerPasswordForgot', operations: [new Post(
    uriTemplate: '/customer/password/forgot',
    status: 202,
    cacheHeaders: ['no_store' => true],
    openapi: new Operation(
        responses: [
            '202' => new Response('The request was accepted. The same empty body and headers for every address, also for input that is none.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member.'),
            '429' => new Response('Ten requests an hour of the client or three of the address are spent, with `Retry-After`.'),
            '503' => new Response('`store_unavailable`.'),
        ],
        summary: 'Asks for a link that sets a new password.',
        description: 'Only an active customer account gets a mail, at most one in 15 minutes; its link works once within 60 minutes and ends the one before. A staff account with the address plays no part. Form token of `GET /api/forms/token?form=account-forgot`.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    name: CustomerCredentialProcessor::FORGOT,
    processor: CustomerCredentialProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerPasswordForgot
{
    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['maxLength' => 254])]
        public string $email,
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
