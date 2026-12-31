<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerPasswordConfirmProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** The step-up of the customer area (plan 31, section 6.1): a remembered session confirms the password once. */
#[ApiResource(shortName: 'CustomerPasswordConfirm', operations: [new Post(
    uriTemplate: '/customer/login/confirm',
    defaults: ['_action' => AccountActions::ACCESS, '_fresh_password' => false],
    stateless: false,
    status: 204,
    openapi: new Operation(
        responses: [
            '204' => new Response('This session is now fully signed in, under a new session id.'),
            '401' => new Response('No valid customer session.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '422' => new Response('Wrong password (`validation`, `password`: `invalid`) or a member other than `password`.'),
            '429' => new Response('The sign-in windows of the account are spent, with `Retry-After`.'),
            '503' => new Response('The limiter store is unavailable.'),
        ],
        summary: 'Confirms the password once for this remembered customer session.',
        description: 'Body: `{"password": "…"}`. A session that was restored by "stay signed in" needs this before it ends a device. ' .
            'A wrong password spends the sign-in windows of the account.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerPasswordConfirmProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerPasswordConfirm
{
    public function __construct(#[ApiProperty(openapiContext: ['format' => 'password', 'maxLength' => 128])] public string $password)
    {
    }
}
