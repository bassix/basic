<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** The result of initial image processing, without paths or converter diagnostics. */
final readonly class MediaProcessed
{
    /** @param 'ready'|'failed' $status */
    public function __construct(public string $id, public string $status, public ?string $origin)
    {
    }
}
