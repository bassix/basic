<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailOutboxProvider;

#[ApiResource(shortName: 'MailOutboxRecipients', operations: [
    new Get(uriTemplate: '/admin/outbox/{id}/recipients', defaults: ['_action' => 'mail.outbox.manage'], requirements: ['id' => '[0-9a-fA-F-]{36}'], stateless: false, provider: MailOutboxProvider::class),
])]
final readonly class MailOutboxRecipients
{
    /** @param list<array<string,mixed>> $items
     * @param array<string,int>|null $aggregate
     */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public ?array $aggregate = null, public ?bool $canSearch = null, public ?bool $retryAvailable = null)
    {
    }
}
