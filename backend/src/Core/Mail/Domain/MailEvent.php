<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** Metadata-only transition; no address, body, credential or provider response. */
class MailEvent
{
    public function __construct(
        public readonly string $id,
        public readonly string $intentId,
        public readonly string $dimension,
        public readonly string $state,
        public readonly \DateTimeImmutable $at,
        public readonly ?string $reason = null,
    ) {
        if (!\in_array($dimension, ['sending', 'filing', 'delivery'], true)) {
            throw new \InvalidArgumentException('Unknown mail event dimension.');
        }
    }
}
