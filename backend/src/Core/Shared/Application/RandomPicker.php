<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface RandomPicker
{
    public function pickIndex(int $count): int;
}
