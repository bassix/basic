<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

/** A successful flock that protects nothing, isolated to the subprocess using auto_prepend_file.
 * @param resource $stream
 *
 * @param-out int $wouldBlock */
function flock($stream, int $operation, ?int &$wouldBlock = null): bool
{
    $wouldBlock = 0;

    return true;
}
