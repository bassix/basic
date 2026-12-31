<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Tests\Support\StorageRecords;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;

#[Group('critical')]
final class DoctrineMediaAdminTest extends TestCase
{
    public function testTheVisibleListAndPrivateRevisionShareOneWriterLock(): void
    {
        $asset = new MediaAsset('019a58ab-cdef-7000-8000-abcdefabcdef', str_repeat('a', 64));
        $entities = self::createStub(EntityManagerInterface::class);
        $entities->method('find')->willReturn($asset);
        $storage = dirname(__DIR__, 3) . '/var/media-preview-test-' . bin2hex(random_bytes(8));
        $files = new Filesystem();
        $files->mkdir($storage);

        try {
            $lock = new MediaWriteLock($storage);
            $contender = $lock->lock(MediaWriteLock::WRITE);
            $provider = $this->createMock(MediaUsageProvider::class);
            $provider->expects(self::exactly(2))->method('usages')->willReturnCallback(static function () use ($contender): array {
                self::assertFalse($contender->acquire());

                return [];
            });
            $admin = new DoctrineMediaAdmin($entities, $lock, [$provider], $storage, new NullLogger(), StorageRecords::at($entities, $storage), \App\Tests\Support\MediaNames::plain());
            $admin->read($asset->id, '', 1, 20, true);
            self::assertTrue($contender->acquire());
            $contender->release();
        } finally {
            $files->remove($storage);
        }
    }

    public function testCleanupFailureAfterRowDeletionIsLoggedAndDoesNotResurrectTheAsset(): void
    {
        $asset = new MediaAsset('019a58ab-cdef-7000-8000-abcdefabcdef', str_repeat('a', 64));
        $asset->trash(['kind' => 'trash']);
        $entities = $this->createMock(EntityManagerInterface::class);
        $entities->method('find')->willReturn($asset);
        $entities->expects(self::once())->method('remove')->with($asset);
        $entities->expects(self::once())->method('flush');
        $files = $this->createMock(Filesystem::class);
        $files->expects(self::exactly(4))->method('remove')->willThrowException(new \RuntimeException('Private exception canary'));
        $logger = $this->createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('error')->with('Media cleanup required.', ['event' => 'media_cleanup_failed', 'assetId' => $asset->id]);
        $storage = dirname(__DIR__, 3) . '/var/media-cleanup-test-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($storage);

        try {
            self::assertNull(new DoctrineMediaAdmin($entities, new MediaWriteLock($storage), [], $storage, $logger, StorageRecords::at($entities, $storage), \App\Tests\Support\MediaNames::plain(), $files)->change($asset->id, null, 2));
        } finally {
            new Filesystem()->remove($storage);
        }
    }

    public function testUppercaseUuidDeletesFilesUsingTheStoredAssetId(): void
    {
        $asset = new MediaAsset('019a58ab-cdef-7000-8000-abcdefabcdef', str_repeat('a', 64));
        $asset->trash(['kind' => 'trash']);
        $requestId = strtoupper($asset->id);
        $entities = $this->createMock(EntityManagerInterface::class);
        // A case-insensitive database lookup returns the canonical persisted identifier.
        $entities->expects(self::once())->method('find')->with(MediaAsset::class, $requestId)->willReturn($asset);
        $entities->expects(self::once())->method('refresh')->with($asset);
        $entities->expects(self::once())->method('remove')->with($asset);
        $entities->expects(self::once())->method('flush');
        $storage = dirname(__DIR__, 3) . '/var/media-delete-test-' . bin2hex(random_bytes(8));
        $files = new Filesystem();
        $directories = array_map(static fn (string $prefix): string => $storage . '/' . $prefix . $asset->id, ['private/', 'public/', 'protected/', 'private/work/']);
        $files->mkdir($directories);

        try {
            foreach ($directories as $directory) {
                file_put_contents($directory . '/fixture', 'synthetic media');
            }
            $admin = new DoctrineMediaAdmin($entities, new MediaWriteLock($storage), [], $storage, new NullLogger(), StorageRecords::at($entities, $storage), \App\Tests\Support\MediaNames::plain());
            self::assertNull($admin->change($requestId, null, 2));

            foreach ($directories as $directory) {
                self::assertDirectoryDoesNotExist($directory);
            }
        } finally {
            $files->remove($storage);
        }
    }
}
