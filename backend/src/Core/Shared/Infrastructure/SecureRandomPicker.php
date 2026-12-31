<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure;

use App\Core\Shared\Application\RandomPicker;

final readonly class SecureRandomPicker implements RandomPicker
{
    public function pickIndex(int $count): int
    {
        return random_int(0, $count - 1);
    }
}
