<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** Field rules of the form (R-31-02); each violation is a map with at least `field` and `code`, never the value. Implemented per form. */
interface SubmissionValidator
{
    /** @return list<array<string, string>> */
    public function violations(Submission $submission): array;
}
