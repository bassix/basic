<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** The anti-spam settings of the site (92 `Settings.antispam`): the chain reads them at every check, so an admin change applies at once. */
interface AntiSpamSettings
{
    /** `off`, `contact` or `all` (R-95-14). */
    public function challenge(): string;

    /** @return list<string> */
    public function spamWords(): array;

    public function intakePerHour(): int;

    public function queueMax(): int;
}
