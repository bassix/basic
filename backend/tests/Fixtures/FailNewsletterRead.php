<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Retention;

/**
 * Fail once after the first live entry. Staged and joining files still validate normally.
 *
 * @param resource     $stream
 * @param positive-int $length
 */
function fgets($stream, int $length): string|false
{
    static $failed = false;

    if (!$failed && 0 < ftell($stream) && 'newsletter-erasures.jsonl' === basename(stream_get_meta_data($stream)['uri'] ?? '')) {
        $failed = true;

        return false;
    }

    return \fgets($stream, $length);
}
