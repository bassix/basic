<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Mail\Presentation\Api\MailOutboxProvider;

#[ApiResource(shortName: 'MailOutboxPage', operations: [
    new Get(uriTemplate: '/admin/outbox', defaults: ['_action' => 'mail.outbox.read'], stateless: false, provider: MailOutboxProvider::class),
])]
final readonly class MailOutboxPage
{
    /**
     * @param list<array<string,mixed>>  $items
     * @param array<string,int>          $counts
     * @param list<string>               $kinds
     * @param array<string,list<string>> $kindGroups
     */
    public function __construct(public array $items, public int $total, public int $page, public int $pages, public array $counts = [], public array $kinds = [], public array $kindGroups = [])
    {
    }
}
