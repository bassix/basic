<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Shared\Application\StoragePath;

/**
 * Write a small file so that a reader sees the old or the new content, never a mix: temporary file in the same
 * directory, flush and fsync, rename, fsync of the directory. Guarantee: survives a killed process or container; no
 * claim about host power loss on every file system.
 */
final class DurableFile
{
    public const string TEMPORARY = '.tmp';

    public static function write(string $path, string $content, int $mode = 0600): void
    {
        $directory = dirname($path);

        if (null === StoragePath::real($path) || !is_dir($directory)) {
            throw new \RuntimeException('Media record directory unavailable.');
        }
        $temporary = $path . self::TEMPORARY;

        if (null === StoragePath::real($temporary)) {
            throw new \RuntimeException('Media record not writable.');
        }
        $handle = @fopen($temporary, 'xb');

        if (false === $handle && is_file($temporary)) {
            // A temporary file left by a killed writer: the lock is held, so nobody else is writing.
            unlink($temporary);
            $handle = @fopen($temporary, 'xb');
        }

        if (false === $handle) {
            throw new \RuntimeException('Media record not writable.');
        }

        try {
            $written = fwrite($handle, $content);

            if (strlen($content) !== $written || !fflush($handle) || !fsync($handle)) {
                throw new \RuntimeException('Media record not written.');
            }
        } finally {
            fclose($handle);
        }

        if (!chmod($temporary, $mode)) {
            @unlink($temporary);

            throw new \RuntimeException('Media record mode not set.');
        }

        if (!rename($temporary, $path)) {
            @unlink($temporary);

            throw new \RuntimeException('Media record not installed.');
        }
        self::syncDirectory($directory);
    }

    private static function syncDirectory(string $directory): void
    {
        $handle = @fopen($directory, 'rb');

        if (false !== $handle) {
            @fsync($handle);
            fclose($handle);
        }
    }
}
