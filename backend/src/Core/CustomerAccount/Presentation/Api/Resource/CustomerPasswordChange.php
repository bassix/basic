<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\Response;
use App\Core\CustomerAccount\Application\AccountActions;
use App\Core\CustomerAccount\Presentation\Api\CustomerPasswordChangeProcessor;
use App\Core\Shared\Module\Availability;
use App\Core\Shared\Module\ModuleRegistry;

/** A customer sets a new password with the current one (plan 31, section 6.1). */
#[ApiResource(shortName: 'CustomerPasswordChange', operations: [new Post(
    uriTemplate: '/customer/change-password',
    defaults: ['_action' => AccountActions::PASSWORD, '_fresh_password' => false],
    stateless: false,
    status: 204,
    openapi: new Operation(
        responses: [
            '204' => new Response('Changed. This browser stays signed in under a new session id; every other session and every remembered device of the account ends.'),
            '401' => new Response('No valid customer session.'),
            '403' => new Response('Foreign origin or a content type other than JSON.'),
            '404' => new Response('The customer area is unavailable or off.'),
            '422' => new Response('`validation`: `newPassword` (`required`, `too_short`, `too_long`, `compromised`) or `currentPassword` (`invalid`); `invalid_request` for another member.'),
            '429' => new Response('The sign-in windows of the account are spent, with `Retry-After`.'),
            '503' => new Response('`password_check_unavailable` or `store_unavailable`; nothing changed.'),
        ],
        summary: 'Changes the password of the customer account.',
        description: 'Body: `currentPassword`, `newPassword`. A wrong current password spends the sign-in windows of the account. A notice goes to the account address.',
    ),
    output: false,
    read: false,
    deserialize: false,
    validate: false,
    processor: CustomerPasswordChangeProcessor::class,
    extraProperties: [Availability::KEY => [ModuleRegistry::CUSTOMER_ACCOUNT, true]],
)])]
final readonly class CustomerPasswordChange
{
    public function __construct(
        #[ApiProperty(openapiContext: ['format' => 'password', 'maxLength' => 128])]
        public string $currentPassword,
        #[ApiProperty(openapiContext: ['format' => 'password', 'minLength' => 8, 'maxLength' => 128])]
        public string $newPassword,
    ) {
    }
}
