<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Opens a lock file for flock(). A new file is created first and opened again, because on a folder that Docker Desktop
 * mounts from a Mac nobody sees a lock taken through the handle that created the file (measured, #2717).
 */
final class LockFile
{
    /** @return resource|false */
    public static function open(string $path): mixed
    {
        self::check($path);
        $created = @fopen($path, 'x');

        if (false !== $created) {
            fclose($created);
        }

        return @fopen($path, 'c');
    }

    /** A link would lead the lock out of its folder, a folder cannot be locked by the others, and opening a FIFO waits for ever. */
    public static function check(string $path): void
    {
        clearstatcache(true, $path);

        if (is_link($path) || (file_exists($path) && !is_file($path))) {
            throw new \RuntimeException(\sprintf('The lock file "%s" is not a regular file.', basename($path)));
        }
    }
}
