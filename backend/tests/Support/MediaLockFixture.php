<?php

declare(strict_types=1);

namespace App\Tests\Support;

final class MediaLockFixture
{
    public static function createDirectory(): string
    {
        // Docker's macOS checkout mount can admit competing locks. Keep flock and SQLite on local storage.
        // VerifiedMediaFiles also rejects symlinked ancestors such as /var on macOS.
        $root = realpath(sys_get_temp_dir());

        if (false === $root) {
            throw new \RuntimeException('Cannot resolve the temporary directory.');
        }

        $directory = $root . '/basic-media-lock-' . bin2hex(random_bytes(8));

        if (!mkdir($directory, 0o700)) {
            throw new \RuntimeException('Cannot create the media lock fixture.');
        }

        return $directory;
    }
}
