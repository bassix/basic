<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** An address that no longer receives mail (R-33-31); erasure retains a keyed block until lift replaces its key with `lifted:<id>` audit metadata. */
class MailSuppression
{
    private ?\DateTimeImmutable $liftedAt = null;
    private ?string $liftedBy = null;

    public function __construct(
        public readonly string $id,
        public readonly string $address,
        public readonly string $reason,
        public readonly string $statusCode,
        public readonly \DateTimeImmutable $createdAt,
    ) {
    }

    public function lift(\DateTimeImmutable $at, string $actor): void
    {
        $this->liftedAt ??= $at;
        $this->liftedBy ??= mb_substr($actor, 0, 64);
    }

    public function isActive(): bool
    {
        return !$this->liftedAt instanceof \DateTimeImmutable;
    }
}
