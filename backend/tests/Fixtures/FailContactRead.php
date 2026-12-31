<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Retention;

/**
 * Report EOF once after the first pending and committed pair on the published file.
 *
 * @param resource     $stream
 * @param positive-int $length
 */
function fgets($stream, int $length): string|false
{
    static $lines = 0;

    if (str_ends_with(stream_get_meta_data($stream)['uri'] ?? '', '/mail/deletions.jsonl') && 2 === $lines++) {
        return false;
    }

    return \fgets($stream, $length);
}

/** @param resource $stream */
function feof($stream): bool
{
    return \feof($stream) || str_ends_with(stream_get_meta_data($stream)['uri'] ?? '', '/mail/deletions.jsonl');
}
