<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Budget;

use App\Core\Mail\Application\MailBudgetUnavailable;
use App\Core\Site\Application\MailLimitsReader;

/**
 * The outgoing mail budget (R-95-18, revised 2026-10-28): `Settings.antispam.budgets.mailsPerHour` intents may be
 * charged per hour. The charge itself is one column, `mail_intent.budgeted_at`, written by the claim UPDATE of
 * DoctrineMailIntents under the shared database lock, so it is atomic with the claim and idempotent per intent:
 * retries, takeovers and restarts never charge again, and no crash can consume a slot without recording it. This class
 * only reads the limit; missing settings throw, and the worker keeps the intent queued (fail closed, R-95-12).
 */
final readonly class MailBudget
{
    public const int WINDOW_SECONDS = 3600;

    public function __construct(private MailLimitsReader $rules)
    {
    }

    /** @throws MailBudgetUnavailable when the settings are missing */
    public function mailsPerHour(): int
    {
        return ($this->rules)()->mailsPerHour ?? throw new MailBudgetUnavailable('The site settings are missing, the mail budget is unknown.');
    }
}
