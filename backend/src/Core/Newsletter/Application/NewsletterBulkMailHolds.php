<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\BulkMailHolds;

/** Exposes the Newsletter hold to Mail's bounce processing and deliverability controls. */
final readonly class NewsletterBulkMailHolds implements BulkMailHolds
{
    public function __construct(private NewsletterHolds $holds)
    {
    }

    public function isHeld(): bool
    {
        return $this->holds->isHeld();
    }

    public function hold(\DateTimeImmutable $at): void
    {
        $this->holds->hold($at);
    }

    public function resume(\DateTimeImmutable $at): bool
    {
        return $this->holds->resume($at);
    }

    public function resumedAt(): ?\DateTimeImmutable
    {
        return $this->holds->resumedAt();
    }
}
