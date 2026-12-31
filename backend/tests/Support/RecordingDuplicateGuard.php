<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\DuplicateGuard;
use App\Core\Shared\Application\AntiSpam\Submission;

/** A duplicate guard with a fixed answer that remembers every `ipHash` it was asked about. */
final class RecordingDuplicateGuard implements DuplicateGuard
{
    /** @var list<string> */
    public array $seen = [];

    /** @var list<Submission> */
    public array $submissions = [];

    public function __construct(public bool $answer = false)
    {
    }

    public function isDuplicate(Submission $submission, string $ipHash): bool
    {
        $this->seen[] = $ipHash;
        $this->submissions[] = $submission;

        return $this->answer;
    }
}
