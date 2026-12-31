<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

interface StaffMembers
{
    public function hasAddress(string $address): bool;

    /** @return list<StaffLabel> Active accounts allowed to perform the action. */
    public function eligible(string $action): array;

    public function findEligible(string $id, string $action): ?StaffLabel;

    /**
     * Historical attribution includes accounts that have since lost access.
     *
     * @param list<string> $ids
     *
     * @return array<string, StaffLabel>
     */
    public function labels(array $ids): array;

    public function label(string $id): ?StaffLabel;
}
