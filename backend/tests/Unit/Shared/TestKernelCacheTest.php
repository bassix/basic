<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Tests\Support\TestKernelCache;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;

#[Group('critical')]
final class TestKernelCacheTest extends TestCase
{
    private string $projectDir = '';

    private string $cacheDir = '';

    #[\Override]
    protected function setUp(): void
    {
        $this->projectDir = sys_get_temp_dir() . '/test-kernel-cache-' . bin2hex(random_bytes(8));
        $this->cacheDir = $this->projectDir . '/var/cache/test';
        $filesystem = new Filesystem();

        foreach (['src/Service.php', 'config/services.yaml', 'tests/Support/Kernel.php', 'composer.lock', '.env'] as $path) {
            $filesystem->dumpFile($this->projectDir . '/' . $path, 'initial');
        }
    }

    #[\Override]
    protected function tearDown(): void
    {
        new Filesystem()->remove($this->projectDir);
    }

    #[DataProvider('staleFingerprints')]
    public function testStaleOrMissingFingerprintDiscardsTheOldContainer(?string $fingerprint): void
    {
        $filesystem = new Filesystem();
        $dummy = $this->cacheDir . '/ContainerOld/getRemovedService.php';
        $filesystem->dumpFile($dummy, 'stale container');

        if (null !== $fingerprint) {
            $filesystem->dumpFile($this->cacheDir . '/.container-fingerprint', $fingerprint);
        }

        TestKernelCache::refresh($this->projectDir, $this->cacheDir);

        self::assertFileDoesNotExist($dummy);
        self::assertFileExists($this->cacheDir . '/.container-fingerprint');
        self::assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $filesystem->readFile($this->cacheDir . '/.container-fingerprint'));
    }

    /** @return iterable<string, array{?string}> */
    public static function staleFingerprints(): iterable
    {
        yield 'missing' => [null];

        yield 'stale' => ['previous checkout'];
    }

    public function testMatchingFingerprintKeepsTheCompiledContainer(): void
    {
        TestKernelCache::refresh($this->projectDir, $this->cacheDir);
        $filesystem = new Filesystem();
        $marker = $this->cacheDir . '/.container-fingerprint';
        $fingerprint = $filesystem->readFile($marker);
        $dummy = $this->cacheDir . '/ContainerCurrent.php';
        $filesystem->dumpFile($dummy, 'current container');

        TestKernelCache::refresh($this->projectDir, $this->cacheDir);

        self::assertFileExists($dummy);
        self::assertSame($fingerprint, $filesystem->readFile($marker));
    }

    #[DataProvider('containerInputs')]
    public function testChangedContainerInputDiscardsTheCompiledContainer(string $path): void
    {
        TestKernelCache::refresh($this->projectDir, $this->cacheDir);
        $filesystem = new Filesystem();
        $dummy = $this->cacheDir . '/ContainerOld.php';
        $filesystem->dumpFile($dummy, 'stale container');
        $filesystem->dumpFile($this->projectDir . '/' . $path, 'changed size');

        TestKernelCache::refresh($this->projectDir, $this->cacheDir);

        self::assertFileDoesNotExist($dummy);
    }

    /** @return iterable<string, array{string}> */
    public static function containerInputs(): iterable
    {
        foreach (['src/Service.php', 'config/services.yaml', 'tests/Support/Kernel.php', 'composer.lock', '.env', '.env.test'] as $path) {
            yield $path => [$path];
        }
    }

    public function testChangedMtimeDiscardsTheCompiledContainer(): void
    {
        TestKernelCache::refresh($this->projectDir, $this->cacheDir);
        $dummy = $this->cacheDir . '/ContainerOld.php';
        new Filesystem()->dumpFile($dummy, 'stale container');
        $path = $this->projectDir . '/src/Service.php';
        touch($path, (int) filemtime($path) + 10);

        TestKernelCache::refresh($this->projectDir, $this->cacheDir);

        self::assertFileDoesNotExist($dummy);
    }

    public function testRenamedInputWithUnchangedMtimeAndSizeDiscardsTheCompiledContainer(): void
    {
        TestKernelCache::refresh($this->projectDir, $this->cacheDir);
        $filesystem = new Filesystem();
        $dummy = $this->cacheDir . '/ContainerOld.php';
        $filesystem->dumpFile($dummy, 'stale container');
        $filesystem->rename($this->projectDir . '/src/Service.php', $this->projectDir . '/src/Renamed.php');

        TestKernelCache::refresh($this->projectDir, $this->cacheDir);

        self::assertFileDoesNotExist($dummy);
    }
}
