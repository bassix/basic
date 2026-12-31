<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Recovery;

interface DeletionOutcomes
{
    /** @return array<string, bool> operation to committed, while the caller holds admission */
    public function outcomes(string $path): array;
}
