<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\NavigationEntry;

/** The Structure's address policy for the new page context; editing follows in N2. */
interface StructureEntries
{
    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    public function run(string $root, callable $work): mixed;

    /** Hold the route-catalog lease across independent tree transactions.
     * @template T
     *
     * @param callable(): T $work
     *
     * @return T */
    public function withRouteScope(callable $work): mixed;
    public function requireRoot(string $root): void;
    public function revision(string $root): ?int;

    /** @param array<string, string> $labels */
    public function createPage(string $root, string $entryId, string $pageId, array $labels, ?string $parent, ?string $before, bool $visible = true): void;

    /** @param array<string, string> $labels */
    public function createBuiltin(string $root, string $entryId, array $labels, string $path): void;
    public function createEntry(string $root, NavigationEntry $entry, ?string $parent, ?string $before): void;

    /** @param list<array<string,mixed>> $pages */
    public function guardMove(string $root, string $id, ?string $parent, array $pages, bool $delete = false, bool $addressChange = false): void;
    public function moveEntry(string $root, string $entryId, string $parent): void;
    public function removePage(string $root, string $entryId): void;
    public function pathReserved(string $path, string $locale): bool;
}
