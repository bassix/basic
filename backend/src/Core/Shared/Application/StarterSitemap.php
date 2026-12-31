<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Public starter addresses before a project contributes its own routes. */
interface StarterSitemap
{
    /** @return list<array{path: string, locale: string, alternates: list<array{locale: string, path: string}>}> */
    public function sitemap(): array;
}
