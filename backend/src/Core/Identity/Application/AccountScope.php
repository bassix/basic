<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

interface AccountScope
{
    /**
     * @template T
     *
     * @param callable(string): T $work
     *
     * @return T
     */
    public function within(?string $adminTarget, callable $work): mixed;
}
