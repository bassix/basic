<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\OperatorFooterSnapshot;

/** Published Site read contract: only the released public operator content for mail snapshots (#524). */
interface OperatorMailFooter
{
    /** @param list<string> $locales */
    public function __invoke(array $locales): ?OperatorFooterSnapshot;
}
