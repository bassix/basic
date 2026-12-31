<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** `absent` requires a complete exact Message-ID lookup (HEADER search or bounded full folder metadata scan). */
final readonly class SentMailboxResult
{
    public function __construct(
        public string $state,
        public ?int $uidValidity = null,
        public ?int $uid = null,
    ) {
        if (!\in_array($state, ['found', 'absent', 'uncertain'], true) || ('found' === $state && (null === $uidValidity || null === $uid))) {
            throw new \InvalidArgumentException('Invalid Sent mailbox evidence.');
        }
    }
}
