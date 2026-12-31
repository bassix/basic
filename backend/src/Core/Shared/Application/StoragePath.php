<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\Filesystem\Filesystem;

/**
 * The one check of a path in the media and the mail storage (R-95-44, #2284). Whoever reads, writes or removes a file there
 * takes the path from here before the first operation and again after a wait; StorageUsersTest finds a class that builds one
 * itself, and StorageObjectsTest puts every kind of foreign object in the way of every user.
 *
 * The roots are real paths, because StorageRootPass resolves them once per container build. So a link anywhere in a path
 * was put there later, by an accident or by somebody who wants to lead a read, a write or a removal out of the storage. It
 * is refused at the root, above it and below it, and so is any other object in place of a folder or a file: a FIFO, for
 * example, blocks whoever opens it. A part that does not exist yet is fine.
 */
final class StoragePath
{
    /** A folder to work in: real or missing. */
    public static function folder(string $root, string ...$parts): string
    {
        $path = self::join($root, $parts);
        self::refuse(self::foreign($path, true));

        return $path;
    }

    /** A file to read or to write: regular or missing. */
    public static function file(string $root, string ...$parts): string
    {
        $path = self::join($root, $parts);
        self::refuse(self::foreign($path, false));

        return $path;
    }

    /** An entry to look at or to remove: only what is above it is checked, because removing a link does not follow it. */
    public static function entry(string $root, string ...$parts): string
    {
        $path = self::join($root, $parts);
        self::refuse(self::foreign(\dirname($path), true));

        return $path;
    }

    /** The same path as file(), or null: for a caller that has an answer of its own, such as "not found". */
    public static function real(string $root, string ...$parts): ?string
    {
        $path = self::join($root, $parts);

        return null === self::foreign($path, false) ? $path : null;
    }

    /**
     * Removes a folder that belongs to an asset. Something else in its place goes as well, a link without what it points to.
     * It is reported afterwards, so that a repetition finds nothing and succeeds.
     */
    public static function removeFolder(Filesystem $files, string $root, string ...$parts): void
    {
        $path = self::entry($root, ...$parts);
        $reason = self::foreign($path, true);
        $files->remove($path);
        self::refuse(null === $reason ? null : $reason . ' It is removed; nothing behind it was touched.');
    }

    /** The same for a file. A folder in its place stays, because nothing says whose content it holds. */
    public static function removeFile(Filesystem $files, string $root, string ...$parts): void
    {
        $path = self::entry($root, ...$parts);
        $reason = self::foreign($path, false);

        if (is_dir($path) && !is_link($path)) {
            self::refuse($reason);
        }
        $files->remove($path);
        self::refuse(null === $reason ? null : $reason . ' It is removed; nothing behind it was touched.');
    }

    /**
     * Everything below a folder that does not belong into a storage: links, which are not followed, special files and names
     * with control characters or without valid UTF-8, which no manifest can hold. bin/backup.sh refuses the same.
     *
     * It enters each folder and proves that it is the one it means before it lists it, so a link that takes the place of a folder
     * meanwhile is not followed either. For that it changes the working directory: it is for a command, not for a request.
     *
     * @return list<string> paths relative to the folder, printable
     */
    public static function foreignEntries(string $folder, string $skip = ''): array
    {
        self::refuse(self::foreign($folder, true));

        if (!is_dir($folder)) {
            return [];
        }
        $before = getcwd();
        $found = [];
        $open = [''];

        try {
            while (null !== ($relative = array_pop($open))) {
                $names = @chdir($folder . $relative) && getcwd() === $folder . $relative ? @scandir('.') : false;

                if (false === $names) {
                    throw new \RuntimeException('A folder of the storage cannot be read or was moved.');
                }

                foreach (array_diff($names, ['.', '..']) as $name) {
                    $path = $relative . '/' . $name;

                    if ($path === '/' . $skip) {
                        continue;
                    }
                    $kind = self::type($name);

                    if (!\in_array($kind, ['file', 'dir'], true) || 1 === preg_match('/[\x00-\x1f\x7f]/', $name) || !mb_check_encoding($name, 'UTF-8')) {
                        $found[] = substr((string) preg_replace('/\p{Cc}/u', '?', mb_scrub($path, 'UTF-8')), 1);
                    }

                    if ('dir' === $kind) {
                        $open[] = $path;
                    }
                }
            }
        } finally {
            if (false !== $before) {
                chdir($before);
            }
        }

        return $found;
    }

    /**
     * The type of an entry, or null if missing. A link anywhere on the way counts as a link,
     * and a non-directory above the entry makes its type unknown. Neither is a free name.
     */
    public static function kind(string $path): ?string
    {
        $blocked = self::obstruction(\dirname($path), true);

        return null === $blocked ? self::type($path) : ('link' === $blocked[1] ? 'link' : 'unknown');
    }

    private static function refuse(?string $reason): void
    {
        if (null !== $reason) {
            throw new \RuntimeException($reason);
        }
    }

    private static function type(string $path): ?string
    {
        clearstatcache(true, $path);
        $kind = @filetype($path);

        return false === $kind ? null : $kind;
    }

    /** @return array{string, string}|null first foreign component and its type */
    private static function obstruction(string $path, bool $folder): ?array
    {
        for ($component = $path; !\in_array($component, ['/', '.', ''], true); $component = \dirname($component)) {
            $kind = self::type($component);

            if (null !== $kind && ($folder ? 'dir' : 'file') !== $kind) {
                return [$component, $kind];
            }
            $folder = true;
        }

        return null;
    }

    private static function foreign(string $path, bool $folder): ?string
    {
        $blocked = self::obstruction($path, $folder);

        if (null === $blocked) {
            return null;
        }
        [$component, $kind] = $blocked;

        return \sprintf(match (true) {
            'link' === $kind                => 'The storage folder or file "%s" is a link.',
            $folder || $component !== $path => '"%s" in the storage is not a folder.',
            default                         => '"%s" in the storage is not a regular file.',
        }, basename($component));
    }

    /** @param array<string> $parts */
    private static function join(string $root, array $parts): string
    {
        $path = rtrim($root, '/');

        foreach ($parts as $part) {
            foreach (explode('/', $part) as $name) {
                if (\in_array($name, ['', '.', '..'], true) || str_contains($name, "\0")) {
                    throw new \InvalidArgumentException('Invalid storage path.');
                }
                $path .= '/' . $name;
            }
        }

        return $path;
    }
}
