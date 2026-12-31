<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Api\Resource;

final readonly class DeviceView
{
    public function __construct(public string $id, public string $label, public string $createdAt, public string $lastUsedAt, public ?string $rememberedUntil, public bool $current)
    {
    }
}
