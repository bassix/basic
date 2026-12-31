<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Contact\Application\ContactActivityView;
use App\Core\Contact\Presentation\Api\ContactActivityProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/contact-requests/{id}/activities', defaults: ['_action' => 'contact.read'], stateless: false, provider: ContactActivityProvider::class),
])]
final readonly class ContactActivityPage
{
    /** @param list<ContactActivityView> $items */
    public function __construct(public array $items, public int $total, public int $page, public int $pages)
    {
    }
}
