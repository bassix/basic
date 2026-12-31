<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** The anti-spam decision for every public form submission (92, R-31-02). Never throws for input: every outcome is a Verdict. */
interface AntiSpamInterface
{
    public function check(Submission $submission): Verdict;
}
