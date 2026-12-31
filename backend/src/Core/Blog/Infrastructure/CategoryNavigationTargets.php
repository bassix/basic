<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Site\Application\NavigationCategoryTargets;

/** Select only category identities, translated names and currently available public paths. */
final readonly class CategoryNavigationTargets implements NavigationCategoryTargets
{
    public function __construct(private ReadTaxonomy $taxonomy)
    {
    }

    public function entries(?array $ids = null): array
    {
        return $this->taxonomy->navigationTargets();
    }
}
