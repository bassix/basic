<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Presentation\Api\CustomerSessionsEndProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/**
 * Staff end the sessions and remembered devices of one person of a customer (plan 31, sections 6.3 and 25.6). The route lies with the other
 * admin customer routes and is served by the customer area, which owns sessions and devices.
 */
#[ApiResource(shortName: 'CustomerSessionsEnd', operations: [new Post(
    uriTemplate: '/admin/customers/{id}/persons/{personId}/end-sessions',
    uriVariables: ['id', 'personId'],
    defaults: ['_action' => 'customers.write', '_fresh_password' => true],
    requirements: ['id' => '[0-9a-f-]{36}', 'personId' => '[0-9a-f-]{36}'],
    stateless: false,
    status: 204,
    openapi: new Operation(
        responses: [
            '204' => new Response('Every session and remembered device of this account is ended.'),
            '401' => new Response('No valid staff session.'),
            '403' => new Response('Missing `customers.write`, or `password_confirmation_required`.'),
            '404' => new Response('No such customer, a customer in the trash, no such person of this customer, or Customers or the customer area is off.'),
            '409' => new Response('`state_conflict`: the person has no active account.'),
        ],
        summary: 'Ends every session and remembered device of the account of a person.',
        description: 'Body: `{}`. The person has to sign in again on every device; nothing else changes, also not for other persons of the customer.',
    ),
    input: false,
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerSessionsEndProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final class CustomerSessionsEnd
{
}
