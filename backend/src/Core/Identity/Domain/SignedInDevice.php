<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/** Server-side device identity; validators and session identifiers never leave Infrastructure. */
final class SignedInDevice
{
    public function __construct(
        public readonly string $id,
        public readonly string $userId,
        public readonly string $label,
        public readonly int $createdAt,
        public int $lastUsedAt,
        public int $expiresAt,
        public readonly int $securityVersion,
        public ?string $series = null,
        public ?string $validatorHash = null,
        public ?int $tokenUsedAt = null,
        public ?int $rememberUntil = null,
        public ?string $previousValidatorHash = null,
        public readonly string $entry = 'admin',
    ) {
    }
}
