<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * What can lie in a storage in place of the expected file or folder (#2284). The expected one moves outside first, so an
 * operation that follows a link finds everything it looks for, and only the state of the outside gives it away.
 */
enum PlantedObject: string
{
    case LinkToFile = 'a link to a file';
    case LinkToFolder = 'a link to a folder';
    case DanglingLink = 'a dangling link';
    case OtherKind = 'a folder for a file, a file for a folder';
    case Fifo = 'a FIFO';
    case Unreadable = 'an unreadable entry';

    /** @return bool false when it cannot be planted there: nothing to make unreadable, or root, whom no mode stops */
    public function plant(string $path, bool $folder, string $outside): bool
    {
        $exists = file_exists($path);

        if (self::Unreadable === $this) {
            return $exists && 0 !== posix_geteuid() && chmod($path, 0);
        }

        if (!is_dir(\dirname($path))) {
            return false;
        }
        $moved = $outside . '/moved';

        if ($exists) {
            rename($path, $moved);
        }

        return match ($this) {
            self::LinkToFile   => symlink($exists && !$folder ? $moved : $outside . '/file', $path),
            self::LinkToFolder => symlink($exists && $folder ? $moved : $outside . '/folder', $path),
            self::DanglingLink => symlink($outside . '/missing', $path),
            self::OtherKind    => $folder ? false !== file_put_contents($path, 'foreign') : mkdir($path) && false !== file_put_contents($path . '/foreign', 'foreign'),
            self::Fifo         => posix_mkfifo($path, 0o600),
        };
    }
}
