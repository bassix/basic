<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Hold the media writer lock from document validation through the transaction commit. */
interface DocumentWrites
{
    /**
     * @template T
     *
     * @param callable(): T $write
     *
     * @return T
     */
    public function run(callable $write, bool $files = true): mixed;
}
