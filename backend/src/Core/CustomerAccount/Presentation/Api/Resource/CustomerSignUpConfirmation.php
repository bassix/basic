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

/** Check and redemption of the link of a registration (plan 31, 6.1, R-31-37, R-31-38, R-31-50 to R-31-52). */
#[ApiResource(shortName: 'CustomerSignUpConfirmation', operations: [
    new Post(
        uriTemplate: '/customer/confirm/check',
        status: 200,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '200' => new Response('The link can be redeemed, and nothing is used up. The names and the language of the registration, which anybody can have typed: the page shows them for correction.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`: the same for an unknown, used, replaced or expired link, a closed registration, an address that has an account by now and a customer in the trash.'),
                '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member, also for `password`.'),
                '429' => new Response('60 checks an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Checks the link of a registration without using it.',
            description: 'Body: `token`, the empty honeypot `hp` and the form token `ts0`, `ts`, `nonce`, `sig` of `GET /api/forms/token?form=confirm`.',
        ),
        output: CustomerSignUpDetails::class,
        read: false,
        deserialize: false,
        validate: false,
        name: 'customer_confirm_check',
        processor: CustomerRegistrationProcessor::class,
        extraProperties: self::AREA,
    ),
    new Post(
        uriTemplate: '/customer/confirm',
        status: 204,
        cacheHeaders: ['no_store' => true],
        openapi: new Operation(
            responses: [
                '204' => new Response('The mailbox is proven and the account is active with this password. Nobody is signed in by it.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`, as for the check; nothing changed.'),
                '422' => new Response('Nothing changed and the link stays usable. `token_invalid` or `token_expired` for the form token, `invalid_request` for another member, `validation` with one violation per refused `firstName`, `lastName` or `locale`, or one for `password` (`required`, `too_short`, `too_long`, `compromised`), or `password_check_unavailable`.'),
                '429' => new Response('10 redemptions an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Proves the mailbox of a registration and creates the account.',
            description: 'Creates the customer, or gives the one staff added an account; the registration is deleted. `firstName`, `lastName` and `locale` say who the customer is; one that is left out stays as the registration has it, `null` clears a name. Form token as for the check.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        name: 'customer_confirm',
        processor: CustomerRegistrationProcessor::class,
        extraProperties: self::AREA,
    ),
])]
final readonly class CustomerSignUpConfirmation
{
    private const array AREA = [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]];

    public function __construct(
        #[ApiProperty(required: true, openapiContext: ['minLength' => 43, 'maxLength' => 43])]
        public string $token,
        #[ApiProperty(description: 'Only for the redemption.', required: false, openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $password,
        #[ApiProperty(description: 'Only for the redemption.', required: false, openapiContext: ['type' => ['string', 'null'], 'maxLength' => 100])]
        public ?string $firstName,
        #[ApiProperty(description: 'Only for the redemption.', required: false, openapiContext: ['type' => ['string', 'null'], 'maxLength' => 100])]
        public ?string $lastName,
        #[ApiProperty(description: 'Only for the redemption.', required: false, openapiContext: ['type' => 'string', 'enum' => ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it']])]
        public string $locale,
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
