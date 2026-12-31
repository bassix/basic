<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailSendingGate;
use App\Core\Shared\Application\NewsletterAvailability;

/** The newsletter is offered (sign-up sections, privacy paragraph) only when it can really send and a public list exists to subscribe to (#1361, #1495). */
final readonly class NewsletterOffer implements NewsletterAvailability
{
    public function __construct(private MailSendingGate $gate, private PreferenceCentre $centre)
    {
    }

    public function canSend(): bool
    {
        return null === $this->gate->blockedReason() && [] !== $this->centre->publicLists();
    }
}
