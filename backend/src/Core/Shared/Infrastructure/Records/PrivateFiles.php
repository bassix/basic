<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\StoragePath;

/**
 * File operations of the record commands (#2600). StoragePath checks the path before use.
 * No link is followed, nothing is written through a name that is already there, and no mode is changed on a path: a new file is
 * private from its first byte. An opened file is compared with its name, so both are the same file.
 *
 * The one path that an operator names, the record file of an import, may lead through a link: resolve() follows it once.
 *
 * StoragePreflight looks at every path before the first write; the checks here are the second look, at the moment of use.
 */
final class PrivateFiles
{
    /** The rest of an interrupted import has this ending. The name is new each time, so no older file is ever opened for writing. */
    private const string STAGED = '/\.carry-[0-9a-f]{16}$/D';
    private const string FOREIGN = 'This belongs to another user: %s. Run the command as the user of the PHP container, or give it to that user.';

    /** Keep the command's full path and advice when Core refuses a folder. */
    public static function unavailable(string $folder): RecordsRefused
    {
        $message = 'link' === StoragePath::kind($folder) ? 'A link lies where a private folder belongs: ' : 'The private storage is unavailable: ';

        return new RecordsRefused($message . $folder);
    }

    /** Create a checked folder only on request, with the private mode from the start. */
    public static function directory(string $folder, bool $create = false): void
    {
        try {
            $path = StoragePath::folder($folder);
        } catch (\RuntimeException) {
            throw self::unavailable($folder);
        }

        if ($create && null === StoragePath::kind($path) && !self::make($path)) {
            throw new RecordsRefused('The private storage is unavailable: ' . $folder);
        }
    }

    /** The path with every link on the way to its folder resolved. The last name stays as it is, so a link in place of the file is still seen. */
    public static function resolve(string $path): string
    {
        clearstatcache(true);
        $folder = realpath(\dirname($path));

        return false === $folder ? $path : rtrim($folder, '/') . '/' . basename($path);
    }

    /**
     * A file that is there or not, looked at before anybody opens it: a pipe would let the command wait for ever. Every private file has
     * one name only. Through a second one a write or a new mode reaches a foreign file, and what is erased here lives on there.
     *
     * @param bool $written something is added to the file, so it has to be writable
     * @param bool $closed  its reader refuses a file that is open to others
     *
     * @throws RecordsRefused
     */
    public static function inspectFile(string $path, bool $written = false, bool $closed = false): void
    {
        self::oneName($path);
        $about = null === StoragePath::kind($path) ? false : @lstat($path);

        if (false !== $about) {
            self::refuse($path, match (true) {
                !self::own($about)                                       => self::FOREIGN,
                !is_readable($path) || ($written && !is_writable($path)) => 'This private file cannot be read or written: %s. Set its mode to 600.',
                $closed && 0 !== ($about['mode'] & 077)                  => 'This private file is open to others: %s. Set its mode to 600.',
                default                                                  => null,
            });
        }
    }

    /**
     * A folder that is there or not.
     *
     * @throws RecordsRefused
     */
    public static function inspectFolder(string $folder, bool $closed = false): void
    {
        self::directory($folder);
        $about = null === StoragePath::kind($folder) ? false : @lstat($folder);

        if (false !== $about) {
            self::refuse($folder, match (true) {
                !self::own($about)                                                        => self::FOREIGN,
                !is_readable($folder) || !is_writable($folder) || !is_executable($folder) => 'This private folder cannot be read or written: %s. Set its mode to 700.',
                $closed && 0 !== ($about['mode'] & 077)                                   => 'This private folder is open to others: %s. Set its mode to 700.',
                default                                                                   => null,
            });
        }
    }

    /**
     * No link, nothing but a file, and no second name. The erasure logs ask this, too, before they write.
     *
     * @throws RecordsRefused
     */
    public static function oneName(string ...$paths): void
    {
        foreach ($paths as $path) {
            $kind = StoragePath::kind($path);
            $about = null === $kind ? false : @lstat($path);

            if (false !== $about) {
                self::refuse($path, match (true) {
                    'link' === $kind      => 'A link lies where a private file belongs: %s. Put the real file there.',
                    'file' !== $kind      => 'This is no file, but a private file belongs here: %s. Look at it and move it away.',
                    1 !== $about['nlink'] => 'This private file has a second name (a hard link): %s. Put a real copy here, or remove the name that nobody needs.',
                    default               => null,
                });
            }
        }
    }

    /**
     * An existing file for reading.
     *
     * @return resource
     *
     * @throws RecordsRefused
     */
    public static function open(string $path)
    {
        return self::same('file' === StoragePath::kind($path) ? @fopen($path, 'rb') : false, $path);
    }

    public static function read(string $path): string
    {
        $stream = self::open($path);
        $bytes = stream_get_contents($stream);
        fclose($stream);

        return false === $bytes ? throw new RecordsRefused('A private file cannot be read: ' . $path) : $bytes;
    }

    /** @param resource $stream */
    public static function size($stream): int
    {
        return (int) (fstat($stream)['size'] ?? 0);
    }

    /**
     * SHA-256 of an opened file. The stream then stands at its beginning again.
     *
     * @param resource $stream
     */
    public static function hash($stream): string
    {
        $hash = hash_init('sha256');
        hash_update_stream($hash, $stream);
        rewind($stream);

        return hash_final($hash);
    }

    /**
     * A new private file. It fails when the name exists, also as a link that leads nowhere: PHP follows a link before it opens, even
     * with the mode for new files only, so the name is looked at before and after.
     *
     * @return resource|false
     */
    public static function create(string $path)
    {
        if (null !== StoragePath::kind($path)) {
            return false;
        }
        $previous = umask(0077);

        try {
            $stream = @fopen($path, 'xb');
        } finally {
            umask($previous);
        }

        return false === $stream ? false : self::same($stream, $path);
    }

    /**
     * An unfinished file beside its final place in the store. Its folders are made if they are missing.
     *
     * @return array{resource, string} the stream and the path
     *
     * @throws RecordsRefused
     */
    public static function stage(string $root, string $name): array
    {
        self::directory($root, create: true);
        $folder = $root;

        foreach (\array_slice(explode('/', $name), 0, -1) as $part) {
            $folder .= '/' . $part;
            self::directory($folder, create: true);
        }
        $path = $root . '/' . $name . '.carry-' . bin2hex(random_bytes(8));
        $stream = self::create($path);

        return false === $stream ? throw new RecordsRefused('A private file cannot be written: ' . $path) : [$stream, $path];
    }

    /** Gives a finished file its name, unless something has that name. */
    public static function publish(string $staged, string $path): bool
    {
        return null === StoragePath::kind($path) && @rename($staged, $path);
    }

    /** Takes a name away. Another name of the same file keeps its content; a link and a folder stay. */
    public static function remove(string $path): bool
    {
        return 'file' === StoragePath::kind($path) && @unlink($path);
    }

    /**
     * Takes the name away only while it belongs to this opened file and to nothing else. The file has to be open until now: a new file
     * could get the number (inode) of a closed one.
     *
     * @param resource $stream
     */
    public static function removeOpened($stream, string $path): bool
    {
        // Nothing stands between the comparison and the deletion. The moment that is left is accepted, see docs/security.md.
        return self::isOpened($stream, $path, single: true) && @unlink($path);
    }

    /** @param resource $stream */
    public static function isOpened($stream, string $path, bool $single = false): bool
    {
        try {
            self::same($stream, $path, $single);
        } catch (RecordsRefused) {
            return false;
        }

        return true;
    }

    /**
     * Unfinished files of an interrupted import.
     *
     * @return list<string> paths
     */
    public static function leftovers(RecordFiles $store): array
    {
        $found = [];

        foreach (self::entries($store) as $name) {
            if (self::belongs($store, $name) && 1 === preg_match(self::STAGED, $name) && 'file' === StoragePath::kind($store->root() . '/' . $name)) {
                $found[] = $store->root() . '/' . $name;
            }
        }

        return $found;
    }

    /** Whether a name in the store is one of its files, complete or unfinished. */
    public static function belongs(RecordFiles $store, string $name): bool
    {
        return 1 === preg_match($store->pattern(), (string) preg_replace(self::STAGED, '', $name));
    }

    /**
     * Every name in a store, below its root. A folder comes before what lies in it, so the caller can stop there; only a folder of the
     * store is entered, never a link.
     *
     * @return iterable<string>
     */
    public static function entries(RecordFiles $store, string $folder = ''): iterable
    {
        $path = rtrim($store->root() . '/' . $folder, '/');

        if ('dir' !== StoragePath::kind($path)) {
            return;
        }
        $names = @scandir($path);

        if (false === $names) {
            throw new RecordsRefused('The private storage is unavailable: ' . $path);
        }

        foreach (array_diff($names, ['.', '..']) as $name) {
            $name = $folder . $name;

            yield $name;

            if (1 === preg_match($store->folders(), $name)) {
                yield from self::entries($store, $name . '/');
            }
        }
    }

    /**
     * Adds whole lines to a log. A log with a second name (a hard link) is refused: the lines would appear in that file, too.
     *
     * @throws RecordsRefused
     */
    public static function append(string $path, string $lines): void
    {
        self::directory(\dirname($path), create: true);
        $stream = null === StoragePath::kind($path) ? self::create($path) : self::same('file' === StoragePath::kind($path) ? @fopen($path, 'ab') : false, $path, single: true);

        if (false === $stream) {
            throw new RecordsRefused('The erasure log cannot be written: ' . $path);
        }
        $size = self::size($stream);

        if (\strlen($lines) !== @fwrite($stream, $lines) || !fflush($stream) || !fsync($stream)) {
            // Half a line would make the whole log unreadable for the next erasure.
            ftruncate($stream, max(0, $size));

            throw new RecordsRefused('There is no room for the erasure log, or it cannot be written: ' . $path);
        }
        fclose($stream);
    }

    /**
     * The file whose lock is a lease. Its content and its mode stay as they are.
     *
     * @return resource
     *
     * @throws RecordsRefused
     */
    public static function lock(string $path)
    {
        self::directory(\dirname($path), create: true);
        // Another process can create it at the same moment; then it is opened like every existing one.
        $stream = self::create($path);

        return false === $stream ? self::same('file' === StoragePath::kind($path) ? @fopen($path, 'r+b') : false, $path, single: true) : $stream;
    }

    private static function refuse(string $path, ?string $problem): void
    {
        if (null !== $problem) {
            throw new RecordsRefused(\sprintf($problem, $path));
        }
    }

    /** @param array<array-key, int> $about */
    private static function own(array $about): bool
    {
        return !\function_exists('posix_geteuid') || $about['uid'] === posix_geteuid();
    }

    private static function make(string $folder): bool
    {
        $previous = umask(0077);

        try {
            return @mkdir($folder, 0700, true) || 'dir' === StoragePath::kind($folder);
        } finally {
            umask($previous);
        }
    }

    /**
     * The opened file is the one that has the name now, and a regular one.
     *
     * @param resource|false $stream
     *
     * @return resource
     */
    private static function same($stream, string $path, bool $single = false)
    {
        $opened = false === $stream ? false : fstat($stream);
        clearstatcache(true, $path);
        $named = @lstat($path);

        $same = false !== $opened && false !== $named && [$opened['dev'], $opened['ino']] === [$named['dev'], $named['ino']] && 0100000 === ($named['mode'] & 0170000);

        if (false === $stream || !$same) {
            throw new RecordsRefused('A private file cannot be opened, or it is no regular file: ' . $path);
        }

        if ($single && 1 !== $opened['nlink']) {
            throw new RecordsRefused('This file has a second name (a hard link), so nothing is written to it: ' . $path);
        }

        return $stream;
    }
}
