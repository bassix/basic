<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailOutboxProvider;

#[ApiResource(shortName: 'MailOutboxPreview', operations: [
    new Get(uriTemplate: '/admin/outbox/{id}/preview', defaults: ['_action' => 'mail.outbox.manage'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, provider: MailOutboxProvider::class),
])]
final readonly class MailOutboxPreview
{
    public function __construct(#[ApiProperty(readable: false, identifier: true)] public string $id, public string $subject, public string $html, public string $text, public string $headers)
    {
    }
}
