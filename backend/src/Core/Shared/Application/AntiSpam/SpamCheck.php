<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** One step of the chain: a Verdict ends the chain, `null` passes the submission on to the next step. */
interface SpamCheck
{
    public function check(Submission $submission): ?Verdict;
}
