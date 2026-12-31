<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailBudgetUnavailable;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Mail\Infrastructure\Budget\MailBudget;

/** The module gate precedes account readiness, pause and the bounce safety stop. */
final readonly class DefaultMailSendingGate implements MailSendingGate
{
    public function __construct(private MailAccounts $accounts, private MailBudget $budget, private BulkMailPolicy $bulk)
    {
    }

    /** Whether bulk mail may be queued now; the owner may impose additional constraints. */
    public function canSend(): bool
    {
        return null === $this->blockedReason();
    }

    public function blockedReason(): ?string
    {
        if (!$this->bulk->active()) {
            return self::MODULE_OFF;
        }

        $account = $this->accounts->current();

        return match (true) {
            !$account instanceof \App\Core\Mail\Domain\MailAccount || !$account->smtpReady() => self::NO_ACCOUNT,
            $account->paused()                                                               => self::PAUSED,
            $this->bulk->isHeld()                                                            => self::HELD,
            default                                                                          => null,
        };
    }

    public function mailsPerHour(): int
    {
        try {
            return $this->budget->mailsPerHour();
        } catch (MailBudgetUnavailable) {
            return 0;
        }
    }
}
