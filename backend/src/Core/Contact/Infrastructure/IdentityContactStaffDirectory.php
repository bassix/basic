<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure;

use App\Core\Contact\Application\ContactStaff;
use App\Core\Contact\Application\ContactStaffDirectory;
use App\Core\Identity\Application\StaffLabel;
use App\Core\Identity\Application\StaffMembers;

final readonly class IdentityContactStaffDirectory implements ContactStaffDirectory
{
    private const string ACTION = 'contact.status';

    public function __construct(private StaffMembers $members)
    {
    }

    public function hasAddress(string $address): bool
    {
        return $this->members->hasAddress($address);
    }

    public function eligible(): array
    {
        return array_map($this->member(...), $this->members->eligible(self::ACTION));
    }

    public function findEligible(string $id): ?ContactStaff
    {
        $label = $this->members->findEligible($id, self::ACTION);

        return $label instanceof StaffLabel ? $this->member($label) : null;
    }

    public function authors(array $ids): array
    {
        return array_map($this->member(...), $this->members->labels($ids));
    }

    public function author(string $id): ?ContactStaff
    {
        $label = $this->members->label($id);

        return $label instanceof StaffLabel ? $this->member($label) : null;
    }

    private function member(StaffLabel $label): ContactStaff
    {
        return new ContactStaff($label->id, $label->label);
    }
}
