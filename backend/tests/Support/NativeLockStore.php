<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Symfony\Component\Filesystem\Filesystem;

final class NativeLockStore
{
    public static function dsn(string|false $token): string
    {
        $suffix = \is_string($token) && 1 === preg_match('/^[0-9]+$/', $token) ? '-' . $token : '';

        // Keep flock files off the checkout bind mount, where separate handles may both acquire the lock.
        $checkout = substr(hash('sha256', \dirname(__DIR__, 2)), 0, 16);
        $directory = sys_get_temp_dir() . '/basic-lock-' . $checkout . $suffix;
        new Filesystem()->mkdir($directory, 0o700);

        return 'flock://' . $directory;
    }
}
