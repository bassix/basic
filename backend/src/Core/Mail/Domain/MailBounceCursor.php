<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** Position in the bounce mailbox per account and UIDVALIDITY (R-33-30). */
class MailBounceCursor
{
    public function __construct(public readonly string $sourceKey, private int $uidValidity, private int $lastUid, private \DateTimeImmutable $updatedAt)
    {
    }

    public function uidValidity(): int
    {
        return $this->uidValidity;
    }

    public function lastUid(): int
    {
        return $this->lastUid;
    }

    public function advanced(int $uidValidity, int $lastUid, \DateTimeImmutable $at): self
    {
        $this->uidValidity = $uidValidity;
        $this->lastUid = $lastUid;
        $this->updatedAt = $at;

        return $this;
    }
}
