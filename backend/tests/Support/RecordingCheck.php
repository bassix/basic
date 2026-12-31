<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Shared\Application\AntiSpam\SpamCheck;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\Verdict;

/** A chain step that appends its name to a shared trace and answers a fixed verdict (or passes). */
final readonly class RecordingCheck implements SpamCheck
{
    /** @param \ArrayObject<int, string> $trace */
    public function __construct(private string $name, private \ArrayObject $trace, private ?Verdict $verdict = null)
    {
    }

    public function check(Submission $submission): ?Verdict
    {
        $this->trace[] = $this->name;

        return $this->verdict;
    }
}
