<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

interface DevelopmentPages
{
    /** @return list<string> the loaded fixture languages, with the first two published and the optional third a draft */
    public function load(): array;
}
