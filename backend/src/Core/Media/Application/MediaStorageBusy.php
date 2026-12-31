<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** A request did not get the write lock in time, most likely because a backup runs (#2095). Nothing was written. */
final class MediaStorageBusy extends \RuntimeException
{
    public const int RETRY_AFTER = 60;
}
