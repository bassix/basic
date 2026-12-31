<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

final readonly class RegenerateImage
{
    public function __construct(public string $id, public string $generation)
    {
    }
}
