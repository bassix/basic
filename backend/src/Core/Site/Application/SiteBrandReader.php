<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** Published Site read contract (#554): the brand snapshot, or null while the settings row is missing (before the seed). */
interface SiteBrandReader
{
    public function __invoke(): ?SiteBrand;
}
