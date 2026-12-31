<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\ChallengeVerifier;

/** A challenge verifier with a fixed answer that remembers how often and with which solution it was asked. */
final class RecordingChallengeVerifier implements ChallengeVerifier
{
    public int $calls = 0;

    public ?string $solution = null;

    public function __construct(private readonly bool $answer)
    {
    }

    public function verify(?string $solution): bool
    {
        ++$this->calls;
        $this->solution = $solution;

        return $this->answer;
    }
}
