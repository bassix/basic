<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation;
use ApiPlatform\OpenApi\Model\RequestBody;
use App\Core\Mail\Presentation\Api\MailAccountTestMailState;

#[ApiResource(shortName: 'MailAccountTestMail', operations: [
    new Post(uriTemplate: '/admin/mail-account/test-mail', defaults: ['_action' => 'mail.accounts.write', '_fresh_password' => true], stateless: false, status: 202, openapi: new Operation(summary: 'Queue a fixed test message through the verified SMTP account.', requestBody: new RequestBody('Version, idempotency UUID, and one recipient.', new \ArrayObject(['application/json' => ['schema' => ['type' => 'object', 'additionalProperties' => false, 'required' => ['version', 'id', 'recipient'], 'properties' => ['version' => ['type' => 'integer', 'minimum' => 1], 'id' => ['type' => 'string', 'format' => 'uuid'], 'recipient' => ['type' => 'string', 'maxLength' => 254]]]]]), true)), read: false, deserialize: false, validate: false, processor: MailAccountTestMailState::class),
    new Get(uriTemplate: '/admin/mail-account/test-mail/{id}', defaults: ['_action' => 'mail.accounts.read'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, provider: MailAccountTestMailState::class),
], normalizationContext: ['skip_null_values' => false])]
final readonly class MailAccountTestMail
{
    #[ApiProperty(readable: false, identifier: true)]
    public string $id;

    public function __construct(public string $intentId, public ?string $status = null, string $id = '')
    {
        $this->id = '' === $id ? $intentId : $id;
    }
}
