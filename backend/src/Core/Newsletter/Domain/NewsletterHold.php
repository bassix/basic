<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/** The bounce and recovery rows independently record when campaign delivery stopped and resumed. */
class NewsletterHold
{
    public const string ID = 'newsletter';
    public private(set) ?string $releaseSince = null;
    public private(set) ?string $releaseReason = null;
    private bool $held = false;
    private ?\DateTimeImmutable $heldAt = null;
    private ?\DateTimeImmutable $resumedAt = null;

    public function __construct(public readonly string $id = self::ID)
    {
    }

    public function hold(\DateTimeImmutable $at): void
    {
        $this->held = true;
        $this->heldAt = $at;
    }

    public function resume(\DateTimeImmutable $at, ?string $since = null, ?string $reason = null): void
    {
        $this->held = false;
        $this->resumedAt = $at;

        // A later verified replay does not erase the last accepted gap.
        if (null !== $since && null !== $reason) {
            $this->releaseSince = $since;
            $this->releaseReason = $reason;
        }
    }

    public function isHeld(): bool
    {
        return $this->held;
    }

    public function heldAt(): ?\DateTimeImmutable
    {
        return $this->heldAt;
    }

    public function resumedAt(): ?\DateTimeImmutable
    {
        return $this->resumedAt;
    }
}
