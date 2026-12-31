<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaStorageBusy;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\LockFile;
use App\Tests\Support\MediaLockFixture;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;

#[Group('serial')]
final class MediaWriteLockTest extends TestCase
{
    /** Linux flock works even on the creating handle. Observe the stream lifetime instead. */
    public function testUploadAndLedgerLocksReopenTheFileAfterCreation(): void
    {
        $stream = new class() {
            public mixed $context = null;

            /** @var list<string> */
            public static array $events = [];

            public function url_stat(string $path, int $flags): false
            {
                return false;
            }

            public function stream_open(string $path, string $mode, int $options, ?string &$openedPath): bool
            {
                self::$events[] = $mode;

                return true;
            }

            public function stream_close(): void
            {
                self::$events[] = 'close';
            }
        };
        self::assertTrue(stream_wrapper_register('lockprobe', $stream::class));

        try {
            $handle = LockFile::open('lockprobe://new.lock');
            self::assertIsResource($handle);
            self::assertSame(['x', 'close', 'c'], $stream::$events);
            fclose($handle);
        } finally {
            stream_wrapper_unregister('lockprobe');
        }
    }

    /**
     * On a folder that Docker Desktop mounts from a Mac nobody sees a lock taken through the handle that created the file. So
     * the file exists before a lock is handed out; that such a lock excludes others is what the tests of the backup prove there.
     */
    public function testALockFileExistsBeforeTheLockCanBeTaken(): void
    {
        $storage = MediaLockFixture::createDirectory();

        try {
            $lock = new MediaWriteLock($storage)->lock(MediaWriteLock::WRITE);
            $files = glob($storage . '/sf.media-write.*.lock');
            self::assertIsArray($files);
            self::assertCount(1, $files);
            self::assertTrue($lock->acquire());
            self::assertFalse(new LockFactory(new FlockStore($storage))->createLock('media-write')->acquire());
            $lock->release();

            $path = $storage . '/image.lock';
            $first = LockFile::open($path);
            $second = LockFile::open($path);
            self::assertIsResource($first);
            self::assertIsResource($second);
            self::assertTrue(flock($first, LOCK_EX|LOCK_NB));
            self::assertFalse(flock($second, LOCK_EX|LOCK_NB));
        } finally {
            new Filesystem()->remove($storage);
        }
    }

    public function testNestedImportRetainsTheAdmissionLease(): void
    {
        $storage = MediaLockFixture::createDirectory();

        try {
            $writer = new MediaWriteLock($storage);
            $contender = new LockFactory(new FlockStore($storage))->createLock('media-write', 900);
            $writer->run(function () use ($writer, $contender): void {
                $writer->run(static function () use ($contender): void { self::assertFalse($contender->acquire()); });
                self::assertFalse($contender->acquire());
            });
            self::assertTrue($contender->acquire());
            $contender->release();
        } finally {
            new Filesystem()->remove($storage);
        }
    }

    public function testRejectsMissingOrEmptyArgumentsBeforeLoadingAutoloader(): void
    {
        $project = dirname(__DIR__, 3);
        $script = $project . '/bin/media-lock.php';

        foreach ([
            [PHP_BINARY, $script],
            [PHP_BINARY, $script, $project],
            [PHP_BINARY, $script, '', $project . '/var'],
            [PHP_BINARY, $script, $project, ''],
            [PHP_BINARY, '-r', 'unset($_SERVER["argv"]); require $argv[1];', $script],
        ] as $command) {
            $process = proc_open($command, [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
            self::assertIsResource($process);
            fclose($pipes[0]);
            self::assertSame('', stream_get_contents($pipes[1]));
            self::assertSame("Usage: media-lock.php <project-directory> <lock-directory>\n", stream_get_contents($pipes[2]));
            fclose($pipes[1]);
            fclose($pipes[2]);
            self::assertSame(2, proc_close($process));
        }
    }

    public function testBackupLeaseExcludesApplicationWritesAndReleasesOnCompletionOrDisconnect(): void
    {
        $project = dirname(__DIR__, 3);
        $storage = MediaLockFixture::createDirectory();

        try {
            foreach ([true, false] as $release) {
                $process = proc_open([PHP_BINARY, $project . '/bin/media-lock.php', $project, $storage], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);
                self::assertIsResource($process);
                stream_set_timeout($pipes[1], 5);
                self::assertSame("locked\n", fgets($pipes[1]));
                $contender = new LockFactory(new FlockStore($storage))->createLock('media-write', 900);
                self::assertFalse($contender->acquire());

                if ($release) {
                    fwrite($pipes[0], "release\n");
                }
                fclose($pipes[0]);
                self::assertSame('', stream_get_contents($pipes[2]));
                fclose($pipes[1]);
                fclose($pipes[2]);
                self::assertSame($release ? 0 : 1, proc_close($process));
                self::assertSame('written', new MediaWriteLock($storage)->run(static fn (): string => 'written'));
            }
        } finally {
            new Filesystem()->remove($storage);
        }
    }

    /** A backup can take long and there are only five PHP processes: a request gives up after a few seconds (#2095). */
    public function testARequestGivesUpSoonWhileABackupRunsAndWritesNothing(): void
    {
        $project = dirname(__DIR__, 3);
        $storage = MediaLockFixture::createDirectory();
        $process = proc_open([PHP_BINARY, $project . '/bin/media-lock.php', $project, $storage], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes);

        try {
            self::assertIsResource($process);
            self::assertSame("locked\n", fgets($pipes[1]));
            $written = false;
            $started = microtime(true);

            try {
                new MediaWriteLock($storage, request: true, backupWait: 0.2)->run(static function () use (&$written): void { $written = true; });
                self::fail('The request got the lock of the backup.');
            } catch (MediaStorageBusy) {
                self::assertGreaterThanOrEqual(0.2, microtime(true) - $started);
            }
            self::assertFalse($written);
            self::assertLessThan(5, microtime(true) - $started, 'It does not wait for the longer limit of other writers.');
        } finally {
            array_map(fclose(...), $pipes);
            self::assertIsResource($process);
            proc_close($process);
            new Filesystem()->remove($storage);
        }
    }

    /** The built container decides nothing about it: it is made on the command line and serves web requests. */
    public function testTheKindOfTheRequestIsNoDefaultValueThatACompiledContainerCouldKeep(): void
    {
        $parameters = array_column(array_map(static fn (\ReflectionParameter $parameter): array => [$parameter->getName(), $parameter->isDefaultValueAvailable() ? $parameter->getDefaultValue() : 'required'], new \ReflectionMethod(MediaWriteLock::class, '__construct')->getParameters()), 1, 0);
        self::assertArrayHasKey('request', $parameters);
        self::assertNull($parameters['request']);
        self::assertSame(5.0, $parameters['backupWait']);
    }

    /** Another writer is no backup: the request waits for it beyond the short limit, but not for ever. */
    public function testARequestWaitsLongerForAnotherWriterButNotWithoutLimit(): void
    {
        $storage = MediaLockFixture::createDirectory();
        $writer = new LockFactory(new FlockStore($storage))->createLock('media-write', 900);

        try {
            self::assertTrue($writer->acquire());
            $started = microtime(true);

            try {
                new MediaWriteLock($storage, request: true, backupWait: 0.1, writerWait: 0.6)->run(static fn (): string => 'written');
                self::fail('The request did not respect the other writer.');
            } catch (MediaStorageBusy) {
                self::assertGreaterThanOrEqual(0.6, microtime(true) - $started);
            }
            $writer->release();
            self::assertSame('written', new MediaWriteLock($storage, request: true)->run(static fn (): string => 'written'));
        } finally {
            new Filesystem()->remove($storage);
        }
    }
}
