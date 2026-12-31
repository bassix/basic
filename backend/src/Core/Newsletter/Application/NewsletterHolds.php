<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

/** The bounce safety stop of newsletter sending (R-30-04): holds mail of the kind `newsletter` only, never contact, system, reset or invitation mail. */
interface NewsletterHolds
{
    public function recoveryHeld(): bool;

    public function setRecoveryHold(bool $held, \DateTimeImmutable $at, ?string $since = null, ?string $reason = null): void;

    /** @return array{releaseSince?: string, releaseReason?: string} */
    public function lastRecoveryDecision(): array;

    public function isHeld(): bool;

    public function hold(\DateTimeImmutable $at): void;

    public function resume(\DateTimeImmutable $at): bool;

    public function resumedAt(): ?\DateTimeImmutable;
}
