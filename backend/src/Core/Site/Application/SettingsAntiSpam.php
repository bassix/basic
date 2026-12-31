<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Site\Domain\Settings;

/** The anti-spam port on the site settings row (R-95-18: the budgets come from the row, never from code). */
final readonly class SettingsAntiSpam implements AntiSpamSettings
{
    public function __construct(private SiteRepository $site)
    {
    }

    public function challenge(): string
    {
        return $this->settings()->antispamChallenge;
    }

    public function spamWords(): array
    {
        return $this->settings()->antispamSpamWords;
    }

    public function intakePerHour(): int
    {
        return $this->settings()->budgetIntakePerHour;
    }

    public function queueMax(): int
    {
        return $this->settings()->budgetQueueMax;
    }

    private function settings(): Settings
    {
        return $this->site->settings() ?? throw new \LogicException('The site settings row is missing; run the seed.');
    }
}
