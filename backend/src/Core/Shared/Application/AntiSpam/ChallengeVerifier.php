<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** Verifies the challenge solution of a submission (R-95-14); the starter ships a null adapter, a build-out may add ALTCHA. */
interface ChallengeVerifier
{
    public function verify(?string $solution): bool;
}
