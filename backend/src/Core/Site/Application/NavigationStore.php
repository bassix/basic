<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\NavigationEntry;

interface NavigationStore
{
    /** @return list<NavigationEntry> */
    public function entries(string $root = NavigationEntry::TREE): array;

    /** Null means uninitialized; zero or an empty initialized tree is never a fallback. */
    public function revision(string $root = NavigationEntry::TREE): ?int;

    public function save(NavigationEntry $entry): void;

    public function delete(string $id): void;
}
