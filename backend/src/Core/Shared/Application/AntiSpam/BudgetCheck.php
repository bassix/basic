<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;

/**
 * Global budgets from the settings (R-95-18, no number here): accepted submissions in the last hour against
 * `intakePerHour`, queued mail intents (`QueueBacklog` of the Mail context) against `queueMax`. `Retry-After` is a hint
 * for hourly windows, not a promise.
 */
#[AutoconfigureTag('app.spam_check', ['priority' => 500])]
final readonly class BudgetCheck implements SpamCheck
{
    public const int RETRY_AFTER = 300;

    public function __construct(private IntakeCounter $intake, private QueueBacklog $queue, private AntiSpamSettings $settings, private Clock $clock)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        if ($this->intake->acceptedSince($this->clock->now()->modify('-1 hour')) >= $this->settings->intakePerHour()) {
            return Verdict::budgetExceeded(self::RETRY_AFTER, 'intake');
        }

        if ($this->queue->queued() >= $this->settings->queueMax()) {
            return Verdict::budgetExceeded(self::RETRY_AFTER, 'queue');
        }

        return null;
    }
}
