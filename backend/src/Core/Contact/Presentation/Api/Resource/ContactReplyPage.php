<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Contact\Presentation\Api\ContactReplyProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/contact-requests/{id}/replies', defaults: ['_action' => 'contact.reply'], stateless: false, provider: ContactReplyProvider::class),
])]
final readonly class ContactReplyPage
{
    /** @param list<ContactReplyResult> $items */
    public function __construct(
        #[ApiProperty(openapiContext: ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/ContactReplyResult']])]
        public array $items,
        public int $total,
        public int $page,
        public int $pages,
    ) {
    }
}
