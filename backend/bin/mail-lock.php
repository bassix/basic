<?php

declare(strict_types=1);

// mail-lock.php <mail storage>                                    holds the lock of the lists for bin/backup.sh and bin/restore.sh
// mail-lock.php <mail storage> --export-deletions <new file>      a copy of the list of contact deletions and its checksum
// mail-lock.php <mail storage> --seal-erasures <public key> <name>   previous prefixes or "first" on stdin, encrypted lists on stdout
// mail-lock.php <mail storage> --repair-list <list> <new file>    takes a piece that was cut off out of a list; the former list stays as <new file>
$root = $_SERVER['argv'][1] ?? null;
$export = $_SERVER['argv'][2] ?? null;
$wanted = ['--export-deletions' => 4, '--seal-erasures' => 5, '--repair-list' => 5];

if (!is_string($root) || '' === $root || (null !== $export && ($wanted[$export] ?? 0) !== $_SERVER['argc'])) {
    fwrite(STDERR, "Usage: mail-lock.php <mail storage> [--export-deletions <new file> | --seal-erasures <public key> <name> | --repair-list <list> <new file for the former list>]\n");

    exit(2);
}
umask(0077);

// Only a lease may be the first to use the storage. An export from a path that does not exist is a mistake in the path, not an empty storage.
if (null !== $export && !is_link(rtrim($root, '/')) && !is_dir($root)) {
    fwrite(STDERR, "mail-lock: there is no mail storage at {$root}\n");

    exit(1);
}

// An export from the wrong folder says that nobody ever deleted an enquiry, and a restore brings the deleted ones back (#2626). So no link may lead to the
// storage, neither at the start nor under the lock. A backup and a restore follow one, as the application does. Prints which folder it is.
$folder = static function () use ($root): string {
    clearstatcache(true);
    $path = '';

    foreach (explode('/', rtrim($root, '/')) as $step) {
        $path .= $step;

        if (is_link($path)) {
            $real = realpath($root);

            throw new RuntimeException("{$path} is a link, and an export from the wrong folder would say that nothing was ever deleted. Nothing was exported. " . (false === $real ? 'The link leads nowhere.' : "The path leads to {$real}. If the running application has its mails there, call this again with that path."));
        }
        $path .= '/';
    }
    $stat = @stat($root);

    if (false === $stat) {
        throw new RuntimeException("The mail storage {$root} cannot be looked up.");
    }

    return $stat['dev'] . ':' . $stat['ino'];
};

if ('--export-deletions' === $export || '--seal-erasures' === $export) {
    try {
        $storage = $folder();
        $names = @scandir($root); // a warning would land on standard output, where the checksum is expected

        if (false === $names) {
            throw new RuntimeException('The mail storage cannot be read, so nobody knows whether it holds a deletion journal.');
        }

        // Every backup, every restore and every deletion leaves the lock file. Without it this is a folder whose disk is not mounted, or another folder. The
        // lock file is not made here: the next call would find it.
        if ([] === array_intersect(['.snapshot.lock', 'deletions.jsonl'], $names)) {
            throw new RuntimeException(realpath($root) . ' was never used as a mail storage. Nothing was exported. Look whether the path is right and its disk is mounted. If it is the storage of the running application, make a backup first (bin/backup.sh) and call this again.');
        }
    } catch (RuntimeException $error) {
        fwrite(STDERR, "mail-lock: {$error->getMessage()}\n");

        exit(1);
    }
}

if (!is_dir($root) && !@mkdir($root, 0700, true) && !is_dir($root)) {
    exit(1);
}
$path = $root . '/.snapshot.lock';

// A link would lead the lease out of the storage, and opening a FIFO waits for ever.
if (is_link($path) || (file_exists($path) && !is_file($path))) {
    fwrite(STDERR, "mail-lock: .snapshot.lock is not a regular file\n");

    exit(1);
}

// Created first and opened again, as App\Core\Shared\Application\LockFile does and explains; this script has no autoloader.
if (false !== ($created = @fopen($path, 'x'))) {
    fclose($created);
}
$lock = @fopen($path, 'c');

if (false === $lock) {
    exit(1);
}
$deadline = time() + 25;

while (!flock($lock, LOCK_EX|LOCK_NB)) {
    if (time() >= $deadline) {
        if (null !== $export) {
            fwrite(STDERR, "mail-lock: the storage is in use, by a backup for example; nothing was changed, try again later\n");
        }
        fclose($lock);

        exit(1);
    }
    usleep(100000);
}

// What was written is found again after a power failure only when its directory and all above it are on the disk as well.
$syncDirectories = static function (string $file): void {
    $directory = realpath(dirname($file));

    if (false === $directory) {
        throw new RuntimeException('The directory of a new file is unavailable.');
    }

    while (true) {
        $stream = fopen($directory, 'r');

        if (false === $stream) {
            throw new RuntimeException('The directory of a new file is unavailable.');
        }

        try {
            if (!fsync($stream)) {
                throw new RuntimeException('The directory of a new file could not be written to the disk.');
            }
        } finally {
            fclose($stream);
        }
        $parent = dirname($directory);

        if ($parent === $directory) {
            break;
        }
        $directory = $parent;
    }
};

try {
    // A power failure cuts the line that is being written, and the application writes its next entry right behind the cut (#2626). This takes the cut piece
    // out and keeps every whole entry, also one that has lost only its line end. A line that is damaged in another way stops it before anything has changed.
    if ('--repair-list' === $export) {
        [, , , $list, $kept] = $_SERVER['argv'];

        // All repairs share the staging file. Withdrawals alone can append during a snapshot.
        if ('newsletter-withdrawals.jsonl' === $list) {
            $writer = $root . '/.withdrawals.lock';

            if (is_link($writer) || (file_exists($writer) && !is_file($writer))) {
                throw new RuntimeException('The withdrawal lock is not a regular file.');
            }

            if (false !== ($created = @fopen($writer, 'x'))) {
                fclose($created);
            }
            $writerLock = @fopen($writer, 'c');

            if (false === $writerLock || !flock($writerLock, LOCK_EX|LOCK_NB)) {
                throw new RuntimeException('Cannot lock the withdrawal journal. Try again later.');
            }
        }
        $source = $root . '/' . $list;
        $repaired = $root . '/.repaired-list'; // of an interrupted run, if it is there: the lock is ours

        if (!in_array($list, ['deletions.jsonl', 'newsletter-erasures.jsonl', 'newsletter-withdrawals.jsonl', 'account-erasures.jsonl'], true)) {
            throw new RuntimeException('The list is deletions.jsonl, newsletter-erasures.jsonl, newsletter-withdrawals.jsonl or account-erasures.jsonl.');
        }

        if (is_link($source) || !is_file($source) || (fileperms($source) & 077) !== 0) {
            throw new RuntimeException("There is no private list {$list} in {$root}.");
        }

        if (function_exists('posix_geteuid') && fileowner($source) !== posix_geteuid()) {
            throw new RuntimeException("{$list} belongs to another account; run this as the account of the application, which could not read the repaired list otherwise.");
        }

        if (is_link($repaired) || (file_exists($repaired) && !is_file($repaired))) {
            throw new RuntimeException("{$repaired} is in the way and not from this command. Look at it and move it away; nothing was changed.");
        }
        $input = @fopen($source, 'rb');

        if (is_file($repaired) && !@unlink($repaired) || false === $input || false === ($output = @fopen($repaired, 'xb'))) {
            throw new RuntimeException('The list cannot be read, or the storage cannot be written.');
        }

        try {
            $whole = static fn (string $text): bool => json_decode($text) instanceof stdClass;
            $changes = [];

            for ($number = 1; false !== ($line = fgets($input)); ++$number) {
                $ended = str_ends_with($line, "\n");
                $rest = $ended ? substr($line, 0, -1) : $line;
                $entries = $piece = '';

                if ("\n" === $line) { // the end of an entry that is lost, or nothing at all
                    $changes[] = "taken out, line {$number}: an empty line";

                    continue;
                }

                while ('' !== $rest) {
                    // The rest of the line is an entry, or it begins with one: no entry holds another object.
                    $entry = $whole($rest) ? $rest : (1 === preg_match('/^\{[^{}]*\}/', $rest, $found) && $whole($found[0]) ? $found[0] : '');

                    if ('' !== $entry) {
                        $entries .= $entry . "\n";
                        $piece = '';
                    } else { // up to the next place where an entry could begin
                        $next = strpos($rest, '{', 1);
                        $entry = $piece = false === $next ? $rest : substr($rest, 0, $next);
                        $changes[] = "taken out, line {$number}: " . preg_replace('/[^ -~]/', '?', $piece);
                    }
                    $rest = substr($rest, strlen($entry));
                }

                // Behind a cut there is always the next entry, which was written with its line end.
                if ($ended && ('' === $entries || '' !== $piece)) {
                    throw new RuntimeException("Line {$number} of {$list} holds no whole entry at its end and was not cut off either. Nothing was changed; ask for help.");
                }

                if (substr_count($entries, "\n") > (int) $ended) {
                    $changes[] = "kept, line {$number}: an entry that had lost only its line end";
                }

                if (strlen($entries) !== fwrite($output, $entries)) {
                    throw new RuntimeException('The repaired list cannot be written; nothing was changed.');
                }
            }

            if (!feof($input) || !fflush($output) || !fsync($output)) {
                throw new RuntimeException('The list was not read or not written in full; nothing was changed.');
            }

            if ([] === $changes) {
                echo "mail-lock: no line of {$list} is cut off, nothing was changed. If a backup calls the list damaged all the same, the damage has another cause; ask for help\n";

                return;
            }
            $stat = fstat($input);
            $copy = @fopen($kept, 'xb');

            if (false === $copy || false === $stat || !rewind($input) || stream_copy_to_stream($input, $copy) !== $stat['size'] || !fflush($copy) || !fsync($copy)) {
                throw new RuntimeException("The former list cannot be kept as {$kept} (is it there already?); nothing was changed.");
            }
            $syncDirectories($kept);

            if (!rename($repaired, $source)) {
                throw new RuntimeException('The repaired list did not get its name; nothing was changed.');
            }
            $syncDirectories($source);
            echo "mail-lock: {$list} is repaired, the former list is {$kept}.\n" . implode("\n", $changes) . "\n";

            return;
        } finally {
            @unlink($repaired);
        }
    }

    // Source-owner export: erasures share this lease. Concurrent withdrawals must pass the size and digest checks below. The hash is the recovery cutoff,
    // preserved independently of the transferred file; never derive it from a mutable restore input.
    if ('--export-deletions' === $export || '--seal-erasures' === $export) {
        $source = $root . '/deletions.jsonl';
        $destination = $_SERVER['argv'][3];

        // The folder may have been exchanged or unmounted while this waited. The lock has to be the one that the application finds there now.
        $same = static function () use ($folder, $storage, $lock, $path): void {
            $held = fstat($lock);
            $there = $folder() === $storage ? @lstat($path) : false;

            if (false === $held || false === $there || [$held['dev'], $held['ino']] !== [$there['dev'], $there['ino']]) {
                throw new RuntimeException('The mail storage was exchanged during the export, so the export does not count. Call it again.');
            }
        };
        $same();

        // The application creates the journal with the first deletion, so an installation without one has nothing to export (#2626). Only a listing
        // that was read and does not hold the name says so; whatever has the name, or a folder that cannot be read, is refused.
        $names = @scandir($root);

        if (false === $names) {
            throw new RuntimeException('The mail storage cannot be read, so nobody knows whether it holds a deletion journal.');
        }

        if ('--seal-erasures' === $export) {
            require_once __DIR__ . '/verify-erasure-list.php';
            // Each list can fill the container's entire 64 MiB /tmp. Remove the name before writing any private bytes.
            $data = dirname($root) . '/data';

            if (is_dir($data) && !is_link($data)) {
                $stage = $data . '/.erasures-' . bin2hex(random_bytes(16));
                $snapshot = @fopen($stage, 'x+b');

                if (false !== $snapshot && !@unlink($stage)) {
                    throw new RuntimeException('Cannot remove the empty erasure staging file.');
                }
            } else {
                $snapshot = tmpfile();
            }

            if (false === $snapshot) {
                throw new RuntimeException('Cannot stage the erasure lists.');
            }

            $previous = fgets(STDIN, 320);

            if (false === $previous || ("first\n" !== $previous && 1 !== preg_match('/\A(?:[0-9]{1,8}:[a-f0-9]{64} ){2}[0-9]{1,8}:[a-f0-9]{64}(?: [0-9]{1,18}:[a-f0-9]{64})?\n\z/', $previous))) {
                throw new RuntimeException('Cannot read the previous erasure prefixes.');
            }
            $prefixes = "first\n" === $previous ? [] : explode(' ', rtrim($previous));
            $current = [];
            $hash = hash_init('sha256');

            // Fixed order, length and source checksum before each list. No path from the copy is used at recovery.
            foreach (['deletions', 'newsletter-erasures', 'account-erasures', 'newsletter-withdrawals'] as $index => $list) {
                $file = $list . '.jsonl';
                $live = $root . '/' . $file;
                $size = 0;
                $digest = hash('sha256', '');

                if (in_array($file, $names, true)) {
                    $stat = lstat($live);

                    if (false === $stat || is_link($live) || !is_file($live) || 1 !== $stat['nlink'] || ('newsletter-withdrawals' !== $list && $stat['size'] > 67108864)) {
                        throw new RuntimeException("Cannot capture private regular file {$file} within the replay limit.");
                    }

                    try {
                        // Only the original database can settle a pending operation after the archive.
                        verifyErasureList($root, $list, true);
                    } catch (RuntimeException) {
                        throw new RuntimeException("Cannot verify {$file}. Check permissions, damage and unresolved deletions.");
                    }
                    $size = $stat['size'];
                    $digest = hash_file('sha256', $live);
                }

                if (isset($prefixes[$index])) {
                    [$length, $expected] = explode(':', $prefixes[$index]);
                    $length = (int) $length;
                    $prefix = hash_init('sha256');

                    if ($length > 0) {
                        if ($size < $length) {
                            throw new RuntimeException("Missing or shortened {$file} since the last export.");
                        }
                        $input = fopen($live, 'rb');

                        if (false === $input || hash_update_stream($prefix, $input, $length) !== $length) {
                            throw new RuntimeException("Cannot read the previous prefix of {$file}.");
                        }
                        fclose($input);
                    }

                    if (hash_final($prefix) !== $expected) {
                        throw new RuntimeException("Changed history in {$file} since the last export.");
                    }
                }
                $current[] = "{$size}:{$digest}";

                // The fourth header certifies zero bytes before the first unsubscribe.
                // A missing nonempty history already failed the previous-prefix check.
                $header = "{$file} {$size} {$digest}\n";

                if (false === $digest || strlen($header) !== fwrite($snapshot, $header)) {
                    throw new RuntimeException("Cannot record the checksum of {$file}.");
                }

                hash_update($hash, $header);

                if ($size > 0) {
                    $input = fopen($live, 'rb');

                    if (false === $input || hash_update_stream($hash, $input, $size + 1) !== $size || !rewind($input) || stream_copy_to_stream($input, $snapshot, $size + 1) !== $size) {
                        throw new RuntimeException("Cannot capture the complete {$file}.");
                    }
                    fclose($input);
                }
            }
            $same();

            // The share may stall. Writers only wait for the local snapshot.
            if (!flock($lock, LOCK_UN) || !rewind($snapshot)) {
                throw new RuntimeException('Cannot finish the erasure snapshot.');
            }
            // Sealing checks the staged bytes against the digest of the locked sources before writing its end mark.
            $checksum = hash_final($hash);
            $sealed = App\Core\Shared\Infrastructure\Backup\SealedArchive::seal($snapshot, STDOUT, $_SERVER['argv'][3], $_SERVER['argv'][4], $checksum);
            fwrite(STDERR, 'erasure-prefixes: ' . implode(' ', $current) . "\n");
            fwrite(STDERR, 'backup-seal: sealed=' . implode(' ', [...$sealed, $checksum, 'verified']) . "\n");

            return;
        }
        $none = !in_array('deletions.jsonl', $names, true);

        if (!$none && (is_link($source) || !is_file($source) || (fileperms($source) & 077) !== 0)) {
            throw new RuntimeException('A private live deletion journal is required.');
        }
        $sourceDigest = $none ? hash('sha256', '') : @hash_file('sha256', $source);

        if (false === $sourceDigest) {
            throw new RuntimeException('Live deletion journal checksum is unavailable.');
        }
        $input = $none ? fopen('php://memory', 'rb') : @fopen($source, 'rb');
        $output = @fopen($destination, 'xb');

        if (false === $input || false === $output) {
            throw new RuntimeException('Cannot create a new private deletion export.');
        }

        try {
            $stat = fstat($input);

            if (false === $stat || $stat['size'] > 67108864 || stream_copy_to_stream($input, $output, 67108865) !== $stat['size'] || !fflush($output) || !fsync($output)) {
                throw new RuntimeException('Cannot capture the complete deletion journal.');
            }
        } finally {
            fclose($input);
            fclose($output);
        }
        $syncDirectories($destination);
        $digest = hash_file('sha256', $destination);

        if (false === $digest || $digest !== $sourceDigest) {
            throw new RuntimeException('Export differs from the complete live deletion journal.');
        }

        $lines = $deletions = 0;
        $exported = @fopen($destination, 'rb');

        while (false !== $exported && false !== ($line = fgets($exported))) {
            ++$lines;
            $deletions += (int) ('committed' === (json_decode($line, true)['state'] ?? null));
        }

        if (false === $exported || !feof($exported)) {
            throw new RuntimeException('The export cannot be read again.');
        }
        fclose($exported);
        $same();
        $from = realpath($root);
        // A restore writes an empty journal where the site had none, so an empty one can be right.
        fwrite(STDERR, 0 === $lines
            ? "mail-lock: Notice: 0 deletions, from {$from}: " . ($none ? 'it holds no deletion journal' : 'its deletion journal has no entry') . ", so no contact enquiry has been deleted on this installation yet and the export is empty; if you know of a deleted one, stop, because the journal is lost or this is another folder\n"
            : "mail-lock: exported {$deletions} deletions ({$lines} lines), from {$from}/deletions.jsonl\n");
        echo $digest . "\n";

        return;
    }
    echo "locked\n";
    flush();
    $read = [STDIN];
    $write = $except = [];

    // The same limit as media-lock.php: the end of the script closes the stream; two hours are for a stream that nobody closes.
    if (1 !== stream_select($read, $write, $except, 7200) || "release\n" !== fgets(STDIN)) {
        exit(1);
    }
} catch (Throwable $error) {
    fwrite(STDERR, ('--seal-erasures' === $export ? 'backup-seal: ' : 'mail-lock: ') . $error->getMessage() . "\n");

    exit(1);
} finally {
    flock($lock, LOCK_UN);
    fclose($lock);
}
