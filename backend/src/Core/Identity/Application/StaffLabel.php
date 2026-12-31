<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

final readonly class StaffLabel
{
    public function __construct(public string $id, public ?string $label)
    {
    }
}
