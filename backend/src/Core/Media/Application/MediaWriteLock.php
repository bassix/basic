<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

use App\Core\Shared\Application\DocumentWrites;
use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\StorageLocks;
use App\Core\Shared\Application\StoragePath;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\SharedLockInterface;
use Symfony\Component\Lock\Store\FlockStore;

/** All writers and backups share proven lock storage, independently of uploaded files. */
final class MediaWriteLock implements StorageLocks, DocumentWrites
{
    /** The lock of every writer; backend/bin/media-lock.php holds it for a backup. */
    public const string WRITE = 'media-write';

    /** Held by backend/bin/media-lock.php beside the write lock, so that a waiting request knows a backup from another writer. */
    public const string BACKUP = 'media-backup';

    /** Every writer works below these; a link in place of one would lead the write out of the storage (#2284). */
    private const array FOLDERS = ['private', 'private/work', 'public', 'protected'];

    /** Seconds until a request gives up while a backup runs: that can take long, and there are only a few PHP processes. */
    private const float BACKUP_WAIT = 5.0;

    /** Other writers are done within moments. This limit is below the 60 seconds after which nginx stops waiting. */
    private const float WRITER_WAIT = 30.0;

    private bool $held = false;
    private bool $checked = false;

    /** @var list<callable(): void> */
    private array $afterwards = [];
    private readonly string $directory;
    private readonly bool $request;

    public function __construct(
        #[Autowire('%app.media_dir%')]
        private readonly string $storage,
        #[Autowire('%env(default::MEDIA_LOCK_DIR)%')]
        ?string $directory = null,
        /* Requests of visitors and staff wait for a limited time only; workers and commands wait until the lock is free. */
        ?bool $request = null,
        private readonly float $backupWait = self::BACKUP_WAIT,
        private readonly float $writerWait = self::WRITER_WAIT,
    ) {
        // Decided here and not as a default value: the container is built on the command line and could keep the answer from there.
        $this->request = $request ?? \PHP_SAPI !== 'cli';
        $this->directory = null === $directory || '' === $directory ? $storage : $directory;
    }

    /** @param bool $folders false for a caller that touches the lock only */
    public function check(bool $folders = true): void
    {
        // Before the first file operation, the probe included; every time, because a link can appear after the start.
        StoragePath::folder($this->storage);

        foreach ($folders ? self::FOLDERS : [] as $folder) {
            StoragePath::folder($this->storage, $folder);
        }

        if (!$this->checked) {
            if (!str_starts_with($this->directory, '/')) {
                throw new \RuntimeException('Media lock storage must be absolute: ' . $this->directory);
            }
            $this->probe();
            $this->checked = true;
        }
    }

    public function directory(): string
    {
        return $this->directory;
    }

    /**
     * A named lock in the lock folder. FlockStore locks through the handle that creates the file, and LockFile says why such
     * a lock does not count. So the file is there before the lock is handed out; the short read lock disturbs no other reader.
     */
    public function lock(string $name, float $lease = 900): SharedLockInterface
    {
        $this->check(folders: false);
        $locks = new LockFactory(new FlockStore($this->directory));
        $files = $this->lockFiles($name);

        if ([] === $files) {
            $first = $locks->createLock($name, $lease);

            if ($first->acquireRead()) {
                $first->release();
            }
        }
        array_map(LockFile::check(...), $files);

        return $locks->createLock($name, $lease);
    }

    public function imageLockPath(string $id): string
    {
        $this->check(folders: false);

        return $this->directory === $this->storage
            ? StoragePath::file($this->storage, 'private', $id, 'lock')
            : $this->directory . '/image-' . hash('sha256', $id) . '.lock';
    }

    /**
     * A request that cannot get the lock in time ends with MediaStorageBusy, before $write was called.
     *
     * @template T
     *
     * @param callable(): T $write
     * @param bool          $files false for a write to the database only, such as the note that a conversion failed: it has to succeed when a folder of the storage is what failed
     *
     * @return T
     */
    public function run(callable $write, bool $files = true): mixed
    {
        // Nested admission and import retain the outer lease.
        if ($this->held) {
            return $write();
        }
        $this->check($files);
        $lock = $this->lock(self::WRITE);

        if ($this->request) {
            $this->acquireInTime($lock, $this->lock(self::BACKUP));
        } else {
            $lock->acquire(true);
        }
        $this->held = true;

        try {
            $result = $write();

            // Taken one by one, so that a task which throws leaves the rest to the clean-up below.
            while (null !== ($task = array_shift($this->afterwards))) {
                $task();
            }

            return $result;
        } finally {
            $this->afterwards = [];
            $this->held = false;
            $lock->release();
        }
    }

    /**
     * Runs a task when the outermost write has returned, still under the lock. A writer that works inside the
     * transaction of its caller uses it for what must follow the commit, such as the record on the volume. The task is
     * dropped when the write throws, and it runs at once when no write is open.
     *
     * @param callable(): void $task
     */
    public function afterwards(callable $task): void
    {
        if ($this->held) {
            $this->afterwards[] = $task;
        } else {
            $task();
        }
    }

    /** @return list<string> the file of a lock, as FlockStore names it; links are listed as well, also those without a target */
    private function lockFiles(string $name): array
    {
        // It shortens the name to 50 characters and adds a hash of the whole one.
        $files = glob($this->directory . '/sf.' . substr($name, 0, 50) . '.*.lock');

        return false === $files ? [] : $files;
    }

    private function acquireInTime(SharedLockInterface $lock, SharedLockInterface $backup): void
    {
        $started = microtime(true);

        while (!$lock->acquire()) {
            $waited = microtime(true) - $started;

            if ($waited >= $this->writerWait || ($waited >= $this->backupWait && $this->backupRuns($backup))) {
                throw new MediaStorageBusy('The media storage is held by a backup or another writer.');
            }
            usleep(50_000);
        }
    }

    /** A shared lock, so that two waiting requests never take each other for the backup. */
    private function backupRuns(SharedLockInterface $backup): bool
    {
        if (!$backup->acquireRead()) {
            return true;
        }
        $backup->release();

        return false;
    }

    /** A successful flock alone does not prove exclusion on host-shared storage (#1693). */
    private function probe(): void
    {
        $directory = $this->directory;
        $path = false;
        $first = false;
        $second = false;

        try {
            $directoryUnavailable = !is_dir($directory)
                && !@mkdir($directory, 0700, true)
                && !is_dir($directory);

            if ($directoryUnavailable) {
                throw new \RuntimeException();
            }
            $path = @tempnam($directory, '.exclusion-');

            if (false === $path || realpath(dirname($path)) !== realpath($directory)) {
                throw new \RuntimeException();
            }
            $first = @fopen($path, 'r+');
            $second = @fopen($path, 'r+');
            $blocked = 0;

            if (false === $first || false === $second) {
                throw new \RuntimeException();
            }

            if (!flock($first, LOCK_EX|LOCK_NB)) {
                throw new \RuntimeException();
            }
            $overlap = flock($second, LOCK_EX|LOCK_NB, $blocked);

            if ($overlap || 1 !== $blocked) {
                throw new \RuntimeException();
            }
            flock($first, LOCK_UN);

            if (!flock($second, LOCK_EX|LOCK_NB)) {
                throw new \RuntimeException();
            }
        } catch (\Throwable) {
            throw new \RuntimeException('Media lock storage cannot prove exclusive locking: ' . $directory);
        } finally {
            if (is_resource($first)) {
                fclose($first);
            }

            if (is_resource($second)) {
                fclose($second);
            }

            if (false !== $path) {
                @unlink($path);
            }
        }
    }
}
