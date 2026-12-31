<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

/** Singleton durable revision fencing route and content writers across all appearance roots. */
class PageRouteCatalog
{
    public function __construct(public readonly int $id = 1, public readonly int $revision = 0)
    {
    }
}
