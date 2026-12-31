<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Structure keeps its tree and UI; the v4 content owner supplies page identity and stored paths. */
interface PageStructure
{
    public function enabled(): bool;
    public function attached(string $entryId): bool;
    public function validateMove(string $entryId, ?string $parent): void;

    /** @return list<array<string, mixed>> */
    public function pages(string $root, bool $forStructure = false): array;

    /** Managed targets in this menu, including listings unavailable in the chooser.
     * @return array<string,array{trashed:bool,listingOwner:?string}> */
    public function menuTargets(string $root): array;
    public function canLink(string $pageId, bool $unchanged = false): bool;

    /** @return array<string, array<string, string>> */
    public function paths(bool $published): array;

    /** One forest and one root-scoped public-path query.
     * @return array{revision:?int,rows:list<array<string,mixed>>,paths:array<string,array<string,string>>,titles?:array<string,array<string,string>>,homeLocales?:array<string,bool>} */
    public function navigation(string $root): array;

    /** @param array<string, array<string, string>> $before */
    public function confirmPaths(array $before, bool $confirmed): void;

    /** @param array<string, array<string, string>> $before */
    public function changed(string $root, array $before = [], bool $confirmed = false): void;
}
