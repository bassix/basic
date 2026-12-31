<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

interface DemoBackup
{
    public function create(string $engine, string $database): string;
}
