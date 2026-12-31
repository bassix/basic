<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Recovery;

interface RecoverRestore
{
    /**
     * @param callable(string): void $report
     * @param list<string>           $reconciled Journals the operator checked against the current source
     */
    public function recover(callable $report, array $reconciled = []): void;
}
