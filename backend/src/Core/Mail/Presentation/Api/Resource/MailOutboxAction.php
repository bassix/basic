<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Post;
use App\Core\Mail\Presentation\Api\MailOutboxActionProcessor;

#[ApiResource(shortName: 'MailOutboxAction', operations: [
    new Post(uriTemplate: MailOutboxActionProcessor::RESEND, defaults: ['_action' => 'mail.outbox.manage', '_fresh_password' => false], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 202, read: false, deserialize: false, validate: false, processor: MailOutboxActionProcessor::class),
    new Post(uriTemplate: MailOutboxActionProcessor::ARCHIVE_RETRY, defaults: ['_action' => 'mail.outbox.manage', '_fresh_password' => false], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, status: 202, read: false, deserialize: false, validate: false, processor: MailOutboxActionProcessor::class),
])]
final readonly class MailOutboxAction
{
    public function __construct(#[ApiProperty(readable: false, identifier: true)] public string $id, public ?string $intentId = null, public ?string $archiveId = null, public ?string $status = null)
    {
    }
}
