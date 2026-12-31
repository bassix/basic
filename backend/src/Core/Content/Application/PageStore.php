<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

use App\Core\Content\Domain\Page;

interface PageStore
{
    /** Version zero creates a page; otherwise the stored version must match. */
    public function save(Page $page, int $expectedVersion): void;
}
