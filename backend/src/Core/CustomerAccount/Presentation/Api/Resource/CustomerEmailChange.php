<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerEmailChangeProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A customer asks for a new e-mail address (plan 31, section 6.1, R-31-05). */
#[ApiResource(shortName: 'CustomerEmailChange', operations: [new Post(
    uriTemplate: '/customer/email',
    defaults: ['_action' => AccountActions::EMAIL, '_fresh_password' => false],
    stateless: false,
    status: 202,
    openapi: new Operation(
        responses: [
            '202' => new Response('Accepted, without a body and with the same answer for a free address and for one another customer holds. A link of 48 hours goes to a free address; the address of the account stays until the link is confirmed.'),
            '401' => new Response('No valid customer session.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '422' => new Response('`validation`: `newEmail` (`invalid`, `own_address`) or `password` (`invalid`); `invalid_request` for another member.'),
            '429' => new Response('The sign-in windows of the account or its three requests an hour are spent, with `Retry-After`.'),
            '503' => new Response('`store_unavailable`; nothing stored.'),
        ],
        summary: 'Requests a new e-mail address for the customer account.',
        description: 'Body: `newEmail`, `password` (the current one). A request for another address replaces the one before at once. A second request for the same address within the quarter of an hour of its mail window changes nothing: the link that was mailed keeps working. A staff account with the same address is not touched.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerEmailChangeProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerEmailChange
{
    public function __construct(
        #[ApiProperty(description: 'The new e-mail address.', openapiContext: ['maxLength' => 254])]
        public string $newEmail,
        #[ApiProperty(openapiContext: ['format' => 'password', 'maxLength' => 128])]
        public string $password,
    ) {
    }
}
