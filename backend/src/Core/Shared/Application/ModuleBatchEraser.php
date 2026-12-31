<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * An eraser whose targets share rows that are found only by reading a whole table (session payloads): it removes
 * them in one pass when the batch is through, not once per target.
 */
interface ModuleBatchEraser extends ModuleDataEraser
{
    /**
     * Called once per batch after every target is erased, also on a retry of the batch.
     *
     * @param list<string> $keys the keys of this batch that erase() took
     */
    public function finish(string $module, array $keys): void;
}
