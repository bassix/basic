<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface ImageConversion
{
    /** @return list<array{width: int, height: int, bytes: int}> */
    public function convert(string $input, string $work): array;
}
