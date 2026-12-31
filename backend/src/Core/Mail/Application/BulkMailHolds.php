<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** The bounce safety stop applies only to the bulk occasion (R-30-04). */
interface BulkMailHolds
{
    public function isHeld(): bool;

    public function hold(\DateTimeImmutable $at): void;

    /** Lifts the hold; bounces received before this instant never count again. False when nothing was held. */
    public function resume(\DateTimeImmutable $at): bool;

    public function resumedAt(): ?\DateTimeImmutable;
}
