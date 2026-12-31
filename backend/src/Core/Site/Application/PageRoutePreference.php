<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** A staged console replacement may transfer an obsolete address to its completed target placement. */
interface PageRoutePreference
{
    public function winner(string $first, string $second): ?string;
}
