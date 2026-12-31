<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface CustomerNumbers
{
    public function legacy(string $id): string;

    /** @param array<array-key, mixed> $body */
    public function correct(string $actor, bool $legacy, string $id, array $body): void;
}
