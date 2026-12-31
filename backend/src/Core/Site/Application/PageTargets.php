<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Managed Pages as the target of a block field of the kind `page` (#1310): whether an id names a Page, and the address and name of the public ones in one language. */
interface PageTargets
{
    public function exists(string $id): bool;

    /** The Pages a visitor can open in the language, by id: only a published Page with content in that language has an address.
     * @return array<string, array{href: string, title: string}> */
    public function public(string $locale): array;
}
