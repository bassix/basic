<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api\Resource;

use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use App\Core\Contact\Application\ContactStaff;
use App\Core\Contact\Presentation\Api\ContactStaffProvider;

#[ApiResource(operations: [
    new Get(uriTemplate: '/admin/contact-staff', defaults: ['_action' => 'contact.read'], stateless: false, provider: ContactStaffProvider::class),
])]
final readonly class ContactStaffPage
{
    /** @param list<ContactStaff> $items */
    public function __construct(public array $items)
    {
    }
}
