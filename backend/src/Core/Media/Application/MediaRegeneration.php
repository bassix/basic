<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface MediaRegeneration
{
    /** @param array<string, mixed> $input
     * @return array<string, mixed> */
    public function request(string $id, array $input): array;
}
