<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** N2 reuses the existing taxonomy owner; no second term model or slug policy. */
interface EditorTaxonomy
{
    /** @param list<string> $ids
     * @param list<string> $previous */
    public function valid(array $ids, string $kind, array $previous = []): bool;

    /** Active translated paths from the existing taxonomy owner; no translation fallback.
     * @return array<string,string> */
    public function paths(string $kind, string $locale): array;

    /** Caller holds the route/tree transaction and MediaWriteLock.
     * @return list<string> */
    public function create(mixed $names, int $room): array;
}
