<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/** Accepted submissions (stored records that are not spam) since a point in time (R-95-18 intake budget); implemented by the contact context. */
interface IntakeCounter
{
    public function acceptedSince(\DateTimeImmutable $since): int;
}
