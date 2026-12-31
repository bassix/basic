<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** Double-POST protection (R-95-11): the same `ipHash` and content within 60 s is a duplicate; implemented by the contact context. */
interface DuplicateGuard
{
    public function isDuplicate(Submission $submission, string $ipHash): bool;
}
