<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Existing taxonomy lifecycle operations keep their confirmations and reassign the v4 page links. */
interface TaxonomyPages
{
    public function enabled(): bool;

    /** @return array<string,int> */
    public function counts(string $kind, bool $trashed = false): array;

    /** @param list<string> $ids
     * @return array<string,array<string,int>> term id -> page id -> version */
    public function members(string $kind, array $ids): array;

    public function reassign(string $kind, string $id, ?string $target): void;
}
