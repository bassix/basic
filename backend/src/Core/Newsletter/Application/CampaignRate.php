<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailSendingGate;

/**
 * The mails per hour all campaigns together may queue (R-30-34): the configured rate, but never more than the site-wide
 * mail limit minus a reserve (at most half of it) for contact, reset and invitation mail, which share that limit (R-95-18).
 */
final readonly class CampaignRate
{
    public function __construct(private MailSendingGate $gate, private int $ratePerHour, private int $reservePerHour)
    {
    }

    public function perHour(): int
    {
        return min($this->ratePerHour, $this->capPerHour());
    }

    /** What the site limit leaves for newsletter-class mail, whatever rate is configured. */
    public function capPerHour(): int
    {
        $site = $this->gate->mailsPerHour();

        return max(0, $site - min($this->reservePerHour, intdiv($site, 2)));
    }
}
