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

/** Check and redemption of a password reset link (plan 31, 6.1, R-31-35, R-31-37, R-31-38). */
#[ApiResource(shortName: 'CustomerPasswordReset', operations: [
    new Post(
        uriTemplate: '/customer/password/check',
        status: 204,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '204' => new Response('The link can be redeemed. Nothing is used up.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`: the same for an unknown, used, replaced or expired link, an account that is not active and a customer in the trash.'),
                '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member, also for `password`.'),
                '429' => new Response('30 checks an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Checks a password reset link without using it.',
            description: 'Body: `token`, the empty honeypot `hp` and the form token `ts0`, `ts`, `nonce`, `sig` of `GET /api/forms/token?form=account-reset`.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        name: CustomerCredentialProcessor::RESET_CHECK,
        processor: CustomerCredentialProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/customer/password/reset',
        status: 204,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '204' => new Response('The password is set. Every session, remembered device and open link of the account has ended; nobody is signed in by it.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`, as for the check; nothing changed.'),
                '422' => new Response('Nothing changed and the link stays usable. `token_invalid` or `token_expired` for the form token, `invalid_request` for another member, `validation` with one violation for `password` (`required`, `too_short`, `too_long`, `compromised`), or `password_check_unavailable`.'),
                '429' => new Response('5 redemptions an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Sets a new password with a reset link.',
            description: 'The address of the account gets a notice without the password. A staff account with the same address is not touched. Form token as for the check.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        name: CustomerCredentialProcessor::RESET,
        processor: CustomerCredentialProcessor::class,
        extraProperties: self::AREA,
    ),
])]
final readonly class CustomerPasswordReset
{
    private const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 43, 'maxLength' => 43])]
        public string $token,
        #[ApiProperty(description: 'Only for the redemption.', required: false, openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $password,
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
