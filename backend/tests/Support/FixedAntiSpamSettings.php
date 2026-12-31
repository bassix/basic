<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;

/** Anti-spam settings for unit tests: every value is given by the test. */
final readonly class FixedAntiSpamSettings implements AntiSpamSettings
{
    /** @param list<string> $spamWords */
    public function __construct(private string $challenge = 'off', private array $spamWords = [], private int $intakePerHour = 50, private int $queueMax = 250)
    {
    }

    public function challenge(): string
    {
        return $this->challenge;
    }

    public function spamWords(): array
    {
        return $this->spamWords;
    }

    public function intakePerHour(): int
    {
        return $this->intakePerHour;
    }

    public function queueMax(): int
    {
        return $this->queueMax;
    }
}
