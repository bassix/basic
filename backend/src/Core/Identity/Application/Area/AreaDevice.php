<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/** One signed-in device as its owner may see it: no series, no hash, no address. Times are Unix seconds. */
final readonly class AreaDevice
{
    public function __construct(public string $id, public string $label, public int $createdAt, public int $lastUsedAt, public ?int $rememberedUntil, public bool $current)
    {
    }
}
