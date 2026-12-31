<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Only counts leave the server. Workers receive a bounded selection of internal keys. */
interface RetainedModuleData
{
    /** @var list<string> Counts included in the preview but erased with their parent. */
    public const array DERIVED_COUNTS = [];

    /** @return array<string, int> */
    public function counts(): array;

    /** @return iterable<string, string> record type => immutable key */
    public function targets(): iterable;

    public function existsFor(string $module): bool;
}
