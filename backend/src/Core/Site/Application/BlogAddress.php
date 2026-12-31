<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Where the public Blog is: the first published Blog listing in menu order, shown in the menu or not (#2710). */
interface BlogAddress
{
    /** @return array<string, string> Path with the language prefix, per language; empty without a public listing and while Blog is off. */
    public function paths(): array;
}
