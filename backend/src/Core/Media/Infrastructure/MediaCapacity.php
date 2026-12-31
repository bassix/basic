<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DiskReserveReached;
use App\Core\Media\Application\ImageLimits;
use App\Core\Shared\Application\StoragePath;

/** Import and set preflight must leave the same storage reserve plus the bounded processing capacity (R-95-43..45). */
final class MediaCapacity
{
    public static function check(string $storage, int $bytes, int $reserve = ImageLimits::RESERVE): void
    {
        try {
            $path = StoragePath::folder($storage);
        } catch (\RuntimeException $error) {
            throw new \RuntimeException('Cannot measure free disk space for media storage "' . $storage . '": ' . $error->getMessage(), $error->getCode(), previous: $error);
        }

        // A fresh checkout has no media directory yet; probing must not create it or change the store.
        while (!file_exists($path)) {
            $parent = \dirname($path);

            if ($parent === $path) {
                break;
            }
            $path = $parent;
        }
        $free = @disk_free_space($path);

        if (false === $free) {
            throw new \RuntimeException('Cannot measure free disk space for media storage "' . $storage . '" (checked "' . $path . '").');
        }

        if ($free < $reserve + $bytes) {
            throw new DiskReserveReached();
        }
    }
}
