<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Contact\Application\ContactStaffDirectory;
use App\Core\Contact\Presentation\Api\Resource\ContactStaffPage;

/** @implements ProviderInterface<ContactStaffPage> */
final readonly class ContactStaffProvider implements ProviderInterface
{
    public function __construct(private ContactStaffDirectory $staff)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactStaffPage
    {
        return new ContactStaffPage($this->staff->eligible());
    }
}
