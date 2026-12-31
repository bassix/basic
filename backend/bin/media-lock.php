<?php

declare(strict_types=1);

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Infrastructure\Config\StorageRoot;
use Symfony\Component\Dotenv\Dotenv;

$project = $_SERVER['argv'][1] ?? null;
$storage = $_SERVER['argv'][2] ?? null;

if (!is_string($project) || '' === $project || !is_string($storage) || '' === $storage) {
    fwrite(STDERR, "Usage: media-lock.php <project-directory> <lock-directory>\n");

    exit(2);
}

require $project . '/vendor/autoload.php';

try {
    new Dotenv()->bootEnv($project . '/.env');
} catch (Throwable) {
    fwrite(STDERR, "Media lock configuration unavailable.\n");

    exit(1);
}

try {
    $directory = $_SERVER['MEDIA_LOCK_DIR'] ?? $_ENV['MEDIA_LOCK_DIR'] ?? null;

    if (null !== $directory && !is_string($directory)) {
        throw new RuntimeException('MEDIA_LOCK_DIR must name an absolute directory.');
    }
    // The same real path as in the application (StorageRootPass): a release layout reaches the storage through a link.
    $writer = new MediaWriteLock(StorageRoot::resolve($storage), $directory);
    $writer->check();
} catch (RuntimeException $error) {
    fwrite(STDERR, $error->getMessage() . "\n");

    exit(1);
}

// A bounded stdin lease bridges the host script and the shared-volume Symfony lock. The end of the script closes the stream and
// ends the lease at once; the limit is only for a stream that nobody closes. A backup or restore must fit into it.
const LEASE_SECONDS = 7200;
$lock = $writer->lock(MediaWriteLock::WRITE, LEASE_SECONDS);
$deadline = time() + 25;

while (!$lock->acquire()) {
    if (time() >= $deadline) {
        exit(1);
    }
    usleep(100000);
}

// Tells waiting requests that a backup or restore holds the lock and not another writer: they give up after a few seconds.
$backup = $writer->lock(MediaWriteLock::BACKUP, LEASE_SECONDS);
$backup->acquire(true);

try {
    echo "locked\n";
    flush();
    $read = [STDIN];
    $write = $except = [];

    if (1 !== stream_select($read, $write, $except, LEASE_SECONDS) || "release\n" !== fgets(STDIN)) {
        exit(1);
    }
} finally {
    $backup->release();
    $lock->release();
}
