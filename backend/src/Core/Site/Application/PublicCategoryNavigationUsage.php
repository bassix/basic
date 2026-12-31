<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published aggregate read port. The caller must independently authorize disclosure of navigation data. */
interface PublicCategoryNavigationUsage
{
    /** Main-menu category placements, whose branches disappear from public output when their target is removed.
     * @param list<string> $categoryIds */
    public function count(array $categoryIds): int;
}
