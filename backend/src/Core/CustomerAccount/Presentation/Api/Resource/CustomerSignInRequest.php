<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\FirewallHandled;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Sign-in and sign-out of the customer area (plan 31, section 6.1), described here and answered by the customer
 * firewall. Neither carries an action: they are the two firewall-handled rows.
 */
#[ApiResource(shortName: 'CustomerSignIn', operations: [
    new Post(
        uriTemplate: '/customer/login',
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('Signed in: the body of `GET /api/customer/session`, and a new session id under the customer cookie.'),
                '401' => new Response('Refused, with the same answer for every reason: unknown address, wrong password, an invited or deactivated account, a customer in the trash, an address only a staff account holds.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '422' => new Response('Missing or invalid form token; only the purpose `account-login` is accepted.'),
                '429' => new Response('Sign-in budget exceeded, with `Retry-After`.'),
                '503' => new Response('The limiter store is unavailable; nobody is signed in.'),
            ],
            summary: 'Signs a customer account in.',
            description: 'Body: `email`, `password`, the empty honeypot `hp` and the form token `ts0`, `ts`, `nonce`, `sig` of ' .
                '`GET /api/forms/token?form=account-login`. A staff session and its cookies are neither read nor changed.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: FirewallHandled::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
    new Post(
        uriTemplate: '/customer/logout',
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('Signed out; also without a session. The customer session row is destroyed and its cookie cleared.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
            ],
            summary: 'Signs the customer account out.',
            description: 'Body: `{}`. A staff session and its cookies are neither read nor changed.',
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: FirewallHandled::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
])]
final readonly class CustomerSignInRequest
{
    public function __construct(
        #[ApiProperty(openapiContext: ['format' => 'email', 'maxLength' => 254])]
        public string $email,
        #[ApiProperty(openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $password,
        #[ApiProperty(description: 'Honeypot; must stay empty.')]
        public string $hp,
        public string $ts0,
        public string $ts,
        public string $nonce,
        public string $sig,
    ) {
    }
}
