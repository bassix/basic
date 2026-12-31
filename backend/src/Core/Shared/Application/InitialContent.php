<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

interface InitialContent
{
    /** Decide before the first seeder writes and run only after all required seeders succeed.
     * @return (\Closure(): string)|null */
    public function prepare(bool $native): ?\Closure;
}
