<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** Durable, metadata-only request to remove an EML and its sidecar after their database references are cleared. */
class MailContentErasure
{
    private function __construct(
        public readonly string $id,
        public readonly string $relativePath,
        public readonly \DateTimeImmutable $queuedAt,
    ) {
    }

    public static function forIntent(MailIntent $intent, \DateTimeImmutable $now): self
    {
        return new self($intent->id, $intent->createdAt->format('Y/m/') . $intent->id . '.eml', $now);
    }
}
