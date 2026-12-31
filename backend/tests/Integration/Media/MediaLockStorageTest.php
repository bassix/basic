<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Event\ConsoleCommandEvent;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;
use Symfony\Component\Process\InputStream;
use Symfony\Component\Process\Process;

#[Group('critical')]
#[Group('serial')]
final class MediaLockStorageTest extends TestCase
{
    private string $fixture = '';

    protected function setUp(): void
    {
        $this->fixture = realpath(sys_get_temp_dir()) . '/media-lock-storage-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($this->fixture, 0700);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->fixture);
    }

    public function testSeparateStorageProvesExclusionWithoutMovingUploads(): void
    {
        $directory = $this->fixture . '/locks';
        $writer = new MediaWriteLock($this->fixture . '/uploads', $directory);
        $writer->run(function () use ($directory): void {
            $contender = new LockFactory(new FlockStore($directory))->createLock('media-write');
            self::assertFalse($contender->acquire());
        });
        $contender = new LockFactory(new FlockStore($directory))->createLock('media-write');
        self::assertTrue($contender->acquire());
        $contender->release();
        self::assertSame([], glob($directory . '/.exclusion-*'));
        $path = $writer->imageLockPath('asset-id');
        self::assertSame($directory, dirname($path));
        file_put_contents($path, 'image lock');
        self::assertFileExists($path);
        self::assertDirectoryDoesNotExist($this->fixture . '/uploads');
        self::assertSame(
            $this->fixture . '/private/asset-id/lock',
            new MediaWriteLock($this->fixture)->imageLockPath('asset-id'),
        );
    }

    public function testRelativeStorageNeverEntersTheCriticalSection(): void
    {
        $called = false;

        try {
            new MediaWriteLock($this->fixture, 'relative-locks')->run(static function () use (&$called): void {
                $called = true;
            });
            self::fail('Relative lock storage was accepted.');
        } catch (\RuntimeException $error) {
            self::assertSame('Media lock storage must be absolute: relative-locks', $error->getMessage());
        }
        self::assertFalse($called);
    }

    public function testUnusableStorageNamesItsDirectoryAndNeverEntersTheCriticalSection(): void
    {
        $path = $this->fixture . '/file';
        file_put_contents($path, 'not a directory');
        $called = false;

        try {
            new MediaWriteLock($this->fixture, $path)->run(static function () use (&$called): void {
                $called = true;
            });
            self::fail('Unusable lock storage was accepted.');
        } catch (\RuntimeException $error) {
            self::assertSame('Media lock storage cannot prove exclusive locking: ' . $path, $error->getMessage());
        }
        self::assertFalse($called);
    }

    public function testBackupBridgeUsesTheSelectedDotenvDirectoryAndReleasesItsLease(): void
    {
        symlink($this->project() . '/vendor', $this->fixture . '/vendor');
        $directory = $this->fixture . '/selected-locks';
        file_put_contents($this->fixture . '/.env', 'MEDIA_LOCK_DIR=' . $this->fixture . "/unused-locks\n");
        file_put_contents($this->fixture . '/.env.test', 'MEDIA_LOCK_DIR=' . $directory . "\n");
        $input = new InputStream();
        $process = new Process(
            [PHP_BINARY, $this->project() . '/bin/media-lock.php', $this->fixture, $this->fixture . '/uploads'],
            $this->fixture,
            ['APP_ENV' => 'test', 'MEDIA_LOCK_DIR' => false],
            $input,
        );

        try {
            $process->start();
            self::assertTrue($process->waitUntil(static fn (string $type, string $output): bool => "locked\n" === $output));
            $contender = new LockFactory(new FlockStore($directory))->createLock('media-write');
            self::assertFalse($contender->acquire());
            $input->write("release\n");
            $input->close();
            self::assertSame(0, $process->wait(), $process->getErrorOutput());
            self::assertTrue($contender->acquire());
            $contender->release();
            self::assertDirectoryDoesNotExist($this->fixture . '/unused-locks');
            self::assertDirectoryDoesNotExist($this->fixture . '/uploads');
        } finally {
            $input->close();
            $process->stop(0);
        }
    }

    public function testBackupConfigurationErrorsDoNotExposeParserInput(): void
    {
        symlink($this->project() . '/vendor', $this->fixture . '/vendor');
        file_put_contents($this->fixture . '/.env', "MAILER_DSN='private-parser-canary-1693\n");
        $process = new Process([
            PHP_BINARY,
            $this->project() . '/bin/media-lock.php',
            $this->fixture,
            $this->fixture . '/uploads',
        ]);
        self::assertSame(1, $process->run());
        self::assertSame('', $process->getOutput());
        self::assertSame("Media lock configuration unavailable.\n", $process->getErrorOutput());
        self::assertDirectoryDoesNotExist($this->fixture . '/uploads');
    }

    /** @param list<string> $arguments */
    #[DataProvider('unsafeCommands')]
    public function testUnsafeStorageRefusesWorkerAndBackupBeforeWork(array $arguments, int $exit): void
    {
        $directory = $this->fixture . '/locks';
        $process = new Process(
            [PHP_BINARY, '-d', 'auto_prepend_file=' . $this->project() . '/tests/Support/non-excluding-flock.php', ...$arguments],
            $this->project(),
            ['APP_ENV' => 'test', 'APP_DEBUG' => '1', 'MEDIA_LOCK_DIR' => $directory],
        );
        self::assertSame($exit, $process->run(), $process->getErrorOutput());
        $output = $process->getOutput() . $process->getErrorOutput();
        self::assertSame('Media lock storage cannot prove exclusive locking: ' . $directory . "\n", $output);
        self::assertSame([], glob($directory . '/.exclusion-*'));
        self::assertCount(0, new \FilesystemIterator($directory));
    }

    /** @return iterable<string, array{list<string>, int}> */
    public static function unsafeCommands(): iterable
    {
        $project = dirname(__DIR__, 3);

        yield 'backup' => [['bin/media-lock.php', $project, $project . '/var/media'], 1];

        yield 'media worker' => [
            ['bin/console', 'messenger:consume', 'media', '--limit=1', '--no-interaction'],
            ConsoleCommandEvent::RETURN_CODE_DISABLED,
        ];

        yield 'all receivers' => [
            ['bin/console', 'messenger:consume', '--all', '--limit=1', '--no-interaction'],
            ConsoleCommandEvent::RETURN_CODE_DISABLED,
        ];

        yield 'default receivers' => [
            ['bin/console', 'messenger:consume', '--limit=1', '--no-interaction'],
            ConsoleCommandEvent::RETURN_CODE_DISABLED,
        ];
    }

    private function project(): string
    {
        return dirname(__DIR__, 3);
    }
}
