<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface ModuleServiceRegistry
{
    /** @return list<array{service:ModuleService, configured:bool, missing:list<string>, invalid:list<string>}> */
    public function all(): array;
}
