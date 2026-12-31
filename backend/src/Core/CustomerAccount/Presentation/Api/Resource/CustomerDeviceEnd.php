<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerDeviceState;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A customer ends one device or all the others (plan 31, section 6.1); both need a fresh password. */
#[ApiResource(shortName: 'CustomerDeviceEnd', operations: [
    new Post(
        uriTemplate: CustomerDeviceState::END_ONE,
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => true],
        requirements: ['id' => '[0-9a-f-]{36}'],
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('The device is ended. Ending this device signs this browser out.'),
                '401' => new Response('No valid customer session.'),
                '403' => new Response('`password_confirmation_required` in a remembered session, a foreign origin or a content type other than JSON.'),
                '404' => new Response('No such device of this account, or the customer area is unavailable or off.'),
                '429' => new Response('Write budget of the account exceeded, with `Retry-After`.'),
            ],
            summary: 'Ends one signed-in device of the customer account.',
            description: 'Body: `{}`.',
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerDeviceState::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
    new Post(
        uriTemplate: CustomerDeviceState::END_OTHERS,
        defaults: ['_action' => AccountActions::UPDATE, '_fresh_password' => true],
        stateless: false,
        status: 204,
        openapi: new Operation(
            responses: [
                '204' => new Response('Every other device is ended; this one stays signed in.'),
                '401' => new Response('No valid customer session.'),
                '403' => new Response('`password_confirmation_required` in a remembered session, a foreign origin or a content type other than JSON.'),
                '404' => new Response('The customer area is unavailable or off.'),
                '429' => new Response('Write budget of the account exceeded, with `Retry-After`.'),
            ],
            summary: 'Ends every other signed-in device of the customer account.',
            description: 'Body: `{}`.',
        ),
        input: false,
        output: false,
        read: false,
        deserialize: false,
        validate: false,
        processor: CustomerDeviceState::class,
        extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
    ),
])]
final class CustomerDeviceEnd
{
}
