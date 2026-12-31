<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\CustomerEmailChangeConfirmationProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Check and redemption of an e-mail change link of the customer area (plan 31, section 6.1, R-31-37 to R-31-39). Both
 * are discovery rows: they lie in the customer firewall without an access rule, and they answer 401
 * `sign_in_required` themselves unless the caller is signed in to the account that asked for the link.
 */
#[ApiResource(shortName: 'CustomerEmailChangeConfirmation', operations: [
    new Post(
        uriTemplate: CustomerEmailChangeConfirmationProcessor::CHECK,
        stateless: false,
        status: 200,
        openapi: new Operation(
            responses: [
                '200' => new Response('`{newEmail}` of a live link, in a session of the account that asked for it. Nothing is used up.'),
                '401' => new Response('`sign_in_required`: no customer session, or a live link of another account than the one that is signed in. Nothing is used up; the link works after signing in to its account.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`, the same for an unknown, used, replaced or expired link, a link of the staff area and a target another customer holds.'),
                '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member.'),
                '429' => new Response('60 checks an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Reads the new address of an e-mail change link of the customer area.',
            description: 'Body: `token`, the empty honeypot `hp` and the form token `ts0`, `ts`, `nonce`, `sig` of `GET /api/forms/token?form=email-change`.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerEmailChangeConfirmationProcessor::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
    new Post(
        uriTemplate: CustomerEmailChangeConfirmationProcessor::CONFIRM,
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('The address is changed and proven. Every other session and every remembered device of the account ends; the browser that confirmed stays signed in, under a new session id.'),
                '401' => new Response('`sign_in_required`, as for the check; nothing changed and the link stays live.'),
                '403' => new Response('Foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '410' => new Response('`link_invalid`, as for the check; nothing changed.'),
                '422' => new Response('`token_invalid` or `token_expired` for the form token, `invalid_request` for another member.'),
                '429' => new Response('10 redemptions an hour per client are spent, with `Retry-After`.'),
                '503' => new Response('`store_unavailable`.'),
            ],
            summary: 'Confirms the new e-mail address of a customer account.',
            description: 'Body as for the check. The old address gets a notice that does not name the new one. Only the account that asked for the link confirms it, signed in; a visitor, another customer and a staff member get 401 `sign_in_required`.',
        ),
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerEmailChangeConfirmationProcessor::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
])]
final class CustomerEmailChangeConfirmation
{
}
