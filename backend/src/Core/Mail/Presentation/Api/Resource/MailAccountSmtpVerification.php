<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Mail\Presentation\Api\MailAccountSmtpVerificationState;

#[ApiResource(shortName: 'MailAccountSmtpVerification', operations: [new Post(uriTemplate: '/admin/mail-account/verify-smtp', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], stateless: false, status: 200, openapi: new Operation(summary: 'Verify and activate the saved SMTP account without sending a message.', requestBody: new RequestBody('The current account version.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['version'], 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1]]]]]), true)), read: false, deserialize: false, validate: false, processor: MailAccountSmtpVerificationState::class)], normalizationContext: ['skip_null_values' => false])]
final readonly class MailAccountSmtpVerification
{
    /** @param array<string,mixed> $account
     * @param list<array{name:string,status:string}> $stages
     */
    public function __construct(public array $account, public bool $verified, public bool $activated, public array $stages, public ?string $errorCode)
    {
    }
}
