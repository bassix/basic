<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Recovery;

interface DrainErasures
{
    public function drainAll(): int;
}
