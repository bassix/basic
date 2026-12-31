<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

/** A write lost against another editor (SR-07): nothing was written. Carries what the caller needs to start again. */
final class LegalVersionConflict extends \RuntimeException
{
    /**
     * @param int|null $currentVersion the lock version of the revision now, null when it does not exist
     * @param int      $liveRevision   the revision number that is live now (0: none)
     */
    public function __construct(public readonly ?int $currentVersion, public readonly int $liveRevision, ?\Throwable $previous = null)
    {
        parent::__construct('The legal document changed meanwhile.', 0, $previous);
    }
}
