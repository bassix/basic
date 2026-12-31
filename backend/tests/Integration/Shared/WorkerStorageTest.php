<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Tests\Support\WorkerStorage;
use PHPUnit\Framework\Attributes\Group;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class WorkerStorageTest extends KernelTestCase
{
    private ?string $suffix = null;

    protected function setUp(): void
    {
        $this->suffix = $_SERVER['TEST_WORKER_SUFFIX'] ?? null;
    }

    protected function tearDown(): void
    {
        parent::tearDown();

        if (null === $this->suffix) {
            unset($_SERVER['TEST_WORKER_SUFFIX'], $_ENV['TEST_WORKER_SUFFIX']);
        } else {
            $_SERVER['TEST_WORKER_SUFFIX'] = $_ENV['TEST_WORKER_SUFFIX'] = $this->suffix;
        }
    }

    public function testTwoWorkersNeverShareAStorageFolder(): void
    {
        $first = $this->folders('1');
        $second = $this->folders('2');

        self::assertSame([], array_intersect($first, $second));
        self::assertStringEndsWith('/var/media-1', $first['app.media_dir']);
        self::assertStringEndsWith('/var/mail-2', $second['app.mail_dir']);
    }

    /** Tests clear cache pools; the pool of one worker must not be the pool of another one. */
    public function testTwoWorkersNeverShareACachePool(): void
    {
        $this->boot('1');
        $pool = $this->pool();
        $pool->save($pool->getItem('worker-storage-test')->set('one'));

        try {
            self::assertTrue($pool->hasItem('worker-storage-test'));
            $this->boot('2');
            self::assertFalse($this->pool()->hasItem('worker-storage-test'));
        } finally {
            $this->boot('1');
            $this->pool()->deleteItem('worker-storage-test');
        }
    }

    /** A service with a folder of its own below var/media or var/mail would bypass the parameters and be shared again. */
    public function testNoServiceNamesAStorageFolderItself(): void
    {
        $found = [];
        $source = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator(\dirname(__DIR__, 3) . '/src', \FilesystemIterator::SKIP_DOTS));

        foreach ($source as $file) {
            \assert($file instanceof \SplFileInfo);

            if (1 === preg_match('~%kernel\.project_dir%/var/(media|mail)\b~', (string) file_get_contents($file->getPathname()))) {
                $found[] = $file->getFilename();
            }
        }

        self::assertSame([], $found);
    }

    /** @return array<string, string> */
    private function folders(string $worker): array
    {
        $this->boot($worker);
        $folders = [];

        foreach (['app.media_dir', 'app.mail_dir', 'app.newsletter.ledger_dir', 'app.identity.ledger_dir'] as $name) {
            $folder = self::getContainer()->getParameter($name);
            self::assertIsString($folder);
            $folders[$name] = $folder;
        }

        return $folders;
    }

    private function boot(string $worker): void
    {
        self::ensureKernelShutdown();
        $_SERVER['TEST_WORKER_SUFFIX'] = $_ENV['TEST_WORKER_SUFFIX'] = WorkerStorage::suffix($worker);
        self::bootKernel();
    }

    private function pool(): CacheItemPoolInterface
    {
        $pool = self::getContainer()->get('cache.app');
        self::assertInstanceOf(CacheItemPoolInterface::class, $pool);

        return $pool;
    }
}
