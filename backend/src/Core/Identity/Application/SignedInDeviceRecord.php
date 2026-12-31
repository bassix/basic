<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** Immutable internal device snapshot; API resources select their public fields explicitly. */
final readonly class SignedInDeviceRecord
{
    public function __construct(
        public string $id,
        public string $userId,
        public string $label,
        public int $createdAt,
        public int $lastUsedAt,
        public int $expiresAt,
        public int $securityVersion,
        public ?string $series = null,
        public ?string $validatorHash = null,
        public ?int $tokenUsedAt = null,
        public ?int $rememberUntil = null,
        public ?string $previousValidatorHash = null,
        public string $entry = 'admin',
    ) {
    }
}
