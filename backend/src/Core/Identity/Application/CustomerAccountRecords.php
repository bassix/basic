<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Module-wide selection. StaffAccess still erases each account's AccountRecords under lock. */
interface CustomerAccountRecords
{
    public function exists(): bool;

    /** @return array<string, int> */
    public function counts(): array;

    /** @return iterable<string, string> record type => immutable key */
    public function targets(): iterable;

    public function erase(string $type, string $key): bool;
}
