<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface PagePaths
{
    public function resolve(string $locale, string $path): ?PathMatch;

    /** Rebuild a page subtree or an addressed Structure group, including its addressed ancestors. */
    public function rebuild(string $pageId): void;
    public function rebuildRoot(string $root): void;

    /** Console set cutover: rebuild once after the whole target tree has been written.
     * Obsolete owners retain uncontested addresses until pruning; target addresses take precedence.
     *
     * @template T
     *
     * @param list<string>  $retiring
     * @param callable(): T $work
     *
     * @return T */
    public function replaceSet(string $root, array $retiring, callable $work): mixed;
}
