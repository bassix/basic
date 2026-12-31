<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\Records;

/** Remembers what a fresh installation writes by itself, the base seed and a content set. Only these rows give way at an import (#2600). */
interface FreshInstallation
{
    /**
     * @template T
     *
     * @param callable(): T $work the seed or the content set
     *
     * @return T
     */
    public function write(callable $work): mixed;
}
