<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

interface GreetingNames
{
    /** @return list<string> */
    public function all(): array;
}
