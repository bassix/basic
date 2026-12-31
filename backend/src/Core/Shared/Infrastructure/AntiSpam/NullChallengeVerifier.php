<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\AntiSpam;

use App\Core\Shared\Application\AntiSpam\ChallengeVerifier;
use Psr\Log\LoggerInterface;

/**
 * The starter has no challenge library (R-95-14, decision 2026-10-28): with `antispam.challenge` switched on and no
 * build-out adapter, every submission passes with a warning, so the switch alone never blocks visitors.
 */
final readonly class NullChallengeVerifier implements ChallengeVerifier
{
    public function __construct(private LoggerInterface $abuseLogger)
    {
    }

    public function verify(?string $solution): bool
    {
        $this->abuseLogger->warning('The challenge is enabled but no verifier is installed; the submission is admitted.', ['event' => 'challenge', 'result' => 'not_installed']);

        return true;
    }
}
