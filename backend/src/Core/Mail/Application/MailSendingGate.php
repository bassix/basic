<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Whether bulk mail may be queued now (R-30-34): the contexts read this instead of the account and the safety stop themselves. */
interface MailSendingGate
{
    public const string MODULE_OFF = 'module_off';

    public const string PAUSED = 'communication_paused';

    public const string NO_ACCOUNT = 'no_account';

    public const string HELD = 'newsletter_held';

    /** @return string|null null when sending is possible, otherwise one of the constants */
    public function blockedReason(): ?string;

    /** The site-wide limit of mails per hour all kinds share (R-95-18); 0 when the settings are missing, so nothing bulk is queued. */
    public function mailsPerHour(): int;
}
