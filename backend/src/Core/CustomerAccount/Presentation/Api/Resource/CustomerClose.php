<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerCloseProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A customer closes their account (plan 31, sections 6.1 and 8.2). */
#[ApiResource(shortName: 'CustomerClose', operations: [new Post(
    uriTemplate: '/customer/close',
    defaults: ['_action' => AccountActions::CLOSE, '_fresh_password' => false],
    stateless: false,
    status: 204,
    openapi: new Operation(
        responses: [
            '204' => new Response('Closed. The addresses the customer sees are erased, the customer is in the trash of the administration, and every session, remembered device and open link of the account has ended, this browser included.'),
            '401' => new Response('No valid customer session.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '409' => new Response('`version_conflict`: the customer changed at the same moment; nothing changed here.'),
            '422' => new Response('Wrong password (`validation`, `password`: `invalid`) or a member other than `password`; nothing changed.'),
            '429' => new Response('The sign-in windows of the account are spent, with `Retry-After`.'),
            '503' => new Response('The limiter store is unavailable; nothing changed.'),
        ],
        summary: 'Closes the own account.',
        description: 'Body: `password`. A wrong password spends the sign-in windows of the account. Published comments stay. A confirmation goes to the address of the account.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerCloseProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerClose
{
    public function __construct(#[ApiProperty(openapiContext: ['format' => 'password', 'maxLength' => 128])] public string $password)
    {
    }
}
