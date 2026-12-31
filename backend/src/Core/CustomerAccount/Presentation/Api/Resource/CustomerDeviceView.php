<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Presentation\Api\Resource;

/** One signed-in device as its owner sees it: no series, no hash, no address. */
final readonly class CustomerDeviceView
{
    public function __construct(public string $id, public string $label, public string $createdAt, public string $lastUsedAt, public ?string $rememberedUntil, public bool $current)
    {
    }
}
