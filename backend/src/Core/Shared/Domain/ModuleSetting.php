<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

/** Schema mapping. The settings port reads current values directly, outside the ORM identity map. */
final readonly class ModuleSetting
{
    public function __construct(
        public string $module,
        public string $key,
        public bool|int|string $value,
        public int $version,
        public \DateTimeImmutable $updatedAt,
    ) {
    }
}
