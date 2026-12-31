<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Active people allowed to work contact requests. No address, role or account administration fields cross this port. */
interface ContactStaffDirectory
{
    /** Only the membership decision leaves the directory. */
    public function hasAddress(string $address): bool;

    /** @return list<ContactStaff> */
    public function eligible(): array;

    public function findEligible(string $id): ?ContactStaff;

    /** Existing authors remain attributable after deactivation or a profile change. */
    /** @param list<string> $ids
     * @return array<string,ContactStaff>
     */
    public function authors(array $ids): array;

    public function author(string $id): ?ContactStaff;
}
