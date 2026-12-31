<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\ImportImage;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\RegenerationRetryStrategy;
use App\Core\Media\Infrastructure\ResultQueueFailure;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\GallerySubscriber;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\Exception\CommitFailedRollbackOnly;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\TestWith;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\DoctrineTransport;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Event\WorkerMessageFailedEvent;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\ReceivedStamp;
use Symfony\Component\Messenger\Stamp\RedeliveryStamp;
use Symfony\Component\Uid\Uuid;

final class MediaPipelineTest extends KernelTestCase
{
    private string $storage = '';
    private ?MediaPipeline $pipeline = null;

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->storage = self::getContainer()->getParameter('kernel.project_dir') . '/var/pipeline-test-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir([$this->storage . '/public', $this->storage . '/private']);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->storage);
        parent::tearDown();
    }

    public function testInvalidOriginNeverStoresOrQueuesAnImport(): void
    {
        foreach (['', '../blog', "blog\n", str_repeat('a', 33)] as $origin) {
            try {
                $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', origin: $origin);
                self::fail('Invalid module id accepted.');
            } catch (\DomainException) {
                self::assertSame([], glob($this->storage . '/private/*'));
                self::assertSame(0, $this->entities()->getRepository(MediaAsset::class)->count([]));
                self::assertSame(0, (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
            }
        }
    }

    public function testPrivateImportPublishesAtomicallyAndIsIdempotent(): void
    {
        self::assertInstanceOf(ImportImage::class, self::getContainer()->get(ImportImage::class));
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', origin: 'project_gallery');
        $this->entities()->clear();
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('processing', $asset->status);
        $asset->alt = ['en' => 'Test image', 'de' => 'Testbild'];
        $asset->title = ['en' => 'Test', 'de' => 'Prüfung'];
        $asset->incrementVersion();
        $this->entities()->flush();
        self::assertSame([], glob($this->storage . '/public/*'));
        self::assertFileExists($this->storage . '/private/' . $id . '/original.png');
        self::assertFileExists($this->storage . '/private/' . $id . '/record.json');
        $queue = self::getContainer()->get('messenger.transport.media');
        self::assertInstanceOf(DoctrineTransport::class, $queue);
        self::assertSame(1, $queue->getMessageCount());
        self::assertCount(1, iterator_to_array($queue->get()));
        new Filesystem()->mkdir($this->storage . '/private/work/' . $id);
        file_put_contents($this->storage . '/private/work/' . $id . '/stale.webp', 'interrupted work');
        ($this->pipeline())(new ProcessMedia($id));
        self::assertSame('ready', $asset->status);
        self::assertSame(8, $asset->width);
        self::assertSame(8, $asset->height);
        self::assertCount(1, $asset->variants);
        $variant = $asset->toItem()['variants'][0];
        self::assertSame(['name', 'mime', 'width', 'height', 'bytes', 'url'], array_keys($variant));
        self::assertSame('w8', $variant['name']);
        self::assertSame('image/webp', $variant['mime']);
        self::assertSame([8, 8], [$variant['width'], $variant['height']]);
        self::assertSame('/api/admin/media/' . $id . '/preview/v2-' . $asset->hash . '/8.webp', $variant['url']);
        $path = $this->storage . '/public/' . $id . '/v2-' . $asset->hash . '/8.webp';
        self::assertFileExists($path);
        self::assertSame(filesize($path), $variant['bytes']);
        self::assertGreaterThan(0, $variant['bytes']);
        self::assertArrayNotHasKey('error', $asset->toItem());
        $bytes = file_get_contents($path);
        self::assertStringNotContainsString('MEDIA_CANARY', (string) $bytes);
        self::assertDirectoryDoesNotExist($this->storage . '/private/work/' . $id);
        ($this->pipeline())(new ProcessMedia($id));
        $this->receiveResult($id, 'ready', 'project_gallery');
        self::assertSame($bytes, file_get_contents($path));
        $this->entities()->clear();
        $reloaded = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $reloaded);
        self::assertSame('ready', $reloaded->status);
        self::assertSame(2, $reloaded->version);
        self::assertSame($asset->toItem(), $reloaded->toItem());
    }

    public function testTheRestOfAnInterruptedPublicationIsReplaced(): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        // Killed after the publication and before the database: a valid image of another version of the library.
        $folder = $this->storage . '/public/' . $id . '/v2-' . $asset->hash;
        new Filesystem()->mkdir($folder);
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagewebp($image, $folder . '/8.webp', 10);
        $other = hash_file('sha256', $folder . '/8.webp');
        ($this->pipeline())(new ProcessMedia($id));
        self::assertSame('ready', $asset->status);
        self::assertNotSame($other, hash_file('sha256', $folder . '/8.webp'));
        self::assertSame(filesize($folder . '/8.webp'), $asset->toItem()['variants'][0]['bytes']);
    }

    public function testMismatchLeavesNoAssetOrPrivateCopy(): void
    {
        $before = $this->entities()->getRepository(MediaAsset::class)->count([]);
        copy(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', $this->storage . '/mismatch.jpg');

        try {
            $this->pipeline()->import($this->storage . '/mismatch.jpg');
            self::fail('Mismatched content was accepted.');
        } catch (\DomainException) {
            self::assertSame($before, $this->entities()->getRepository(MediaAsset::class)->count([]));
            self::assertSame([], glob($this->storage . '/private/*'));
        }
    }

    public function testDecodeFailurePublishesNothingAndCleansWork(): void
    {
        $fixture = (string) file_get_contents(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        file_put_contents($this->storage . '/broken.png', substr($fixture, 0, 33));
        $id = $this->pipeline()->import($this->storage . '/broken.png');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('error')->with('Media import failed.', self::callback(static fn (array $context): bool => 'media_import_failed' === $context['event'] && \DomainException::class === $context['causes'][0]['class']));
        ($this->pipeline($logger))(new ProcessMedia($id));
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('failed', $asset->status);
        $this->entities()->clear();
        $reloaded = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $reloaded);
        $this->receiveResult($id, 'failed', null);
        self::assertSame('image_invalid', $reloaded->errorCode);
        self::assertSame(['code' => 'image_invalid'], $reloaded->toItem()['error'] ?? null);
        self::assertSame([], $asset->variants);
        self::assertSame([], glob($this->storage . '/public/*'));
        self::assertDirectoryDoesNotExist($this->storage . '/private/work/' . $id);
    }

    public function testProcessingIoFailureEndsFailedAndCanBeRegenerated(): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $original = $this->storage . '/private/' . $id . '/original.png';
        $hash = hash_file('sha256', $original);
        // Block publication after conversion with a real filesystem error.
        new Filesystem()->remove($this->storage . '/public');
        file_put_contents($this->storage . '/public', 'blocked destination');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('error')->with('Media import failed.', self::callback(static function (array $context): bool {
            self::assertSame('media_import_failed', $context['event']);
            self::assertSame(\RuntimeException::class, $context['causes'][0]['class']);
            self::assertStringNotContainsString('/pipeline-test-', json_encode($context, JSON_THROW_ON_ERROR));

            return true;
        }));

        ($this->pipeline($logger))(new ProcessMedia($id));
        $this->entities()->clear();
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('failed', $asset->status);
        self::assertSame('processing_unavailable', $asset->errorCode);
        self::assertSame(['code' => 'processing_unavailable'], $asset->toItem()['error'] ?? null);
        self::assertSame([], $asset->variants);
        self::assertSame($hash, hash_file('sha256', $original));
        self::assertDirectoryDoesNotExist($this->storage . '/private/work/' . $id);
        new Filesystem()->remove($this->storage . '/public');
        new Filesystem()->mkdir($this->storage . '/public');
        $bus = self::createMock(MessageBusInterface::class);
        $message = null;
        $bus->expects(self::once())->method('dispatch')->willReturnCallback(static function (object $queued) use (&$message, $id): Envelope {
            self::assertInstanceOf(RegenerateImage::class, $queued);
            self::assertSame($id, $queued->id);
            $message = $queued;

            return new Envelope($queued);
        });
        $regenerator = new MediaRegenerator($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), new VerifiedMediaFiles($this->storage), $this->storage, self::getContainer()->get(Clock::class));
        $queued = $regenerator->request($id, ['version' => $asset->version]);
        self::assertSame('queued', $queued['regeneration']['status'] ?? null);
        self::assertInstanceOf(RegenerateImage::class, $message);
        $regenerator($message);
        $this->entities()->clear();
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('ready', $asset->status);
        self::assertNull($asset->errorCode);
        self::assertSame('succeeded', $asset->regeneration['status'] ?? null);
        self::assertCount(1, $asset->variants);
    }

    public function testRemotePathIsRejectedWithoutStorageEffects(): void
    {
        try {
            $this->pipeline()->import('https://example.invalid/image.png');
            self::fail('Remote input was accepted.');
        } catch (\DomainException) {
            self::assertSame([], glob($this->storage . '/private/*'));
            self::assertSame([], glob($this->storage . '/public/*'));
        }
    }

    public function testTimeoutPublishesNothingAndCleansWork(): void
    {
        $bus = self::getContainer()->get('media.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(0.000001), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger());
        $id = $pipeline->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $pipeline(new ProcessMedia($id));
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('failed', $asset->status);
        self::assertSame(['code' => 'image_invalid'], $asset->toItem()['error'] ?? null);
        self::assertSame([], glob($this->storage . '/public/*'));
        self::assertDirectoryDoesNotExist($this->storage . '/private/work/' . $id);
    }

    public function testQueueFailureRollsBackReadyWithoutReportingAConversionFailure(): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $connection = $this->entities()->getConnection();
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::once())->method('dispatch')->willThrowException(new \RuntimeException('Queue unavailable.'));
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger());

        try {
            $pipeline(new ProcessMedia($id));
            self::fail('Queue failure was swallowed.');
        } catch (\RuntimeException $error) {
            self::assertSame('Queue unavailable.', $error->getMessage());
            self::assertSame('processing', $connection->fetchOne('SELECT status FROM media_asset WHERE id = ?', [$id]));
        }
    }

    #[TestWith([false], 'dispatch fails')]
    #[TestWith([true], 'commit fails')]
    public function testResultInsertRollsBackWithReadyAndRedeliveryFinishesOnce(bool $failCommit): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', origin: 'project_gallery');
        $connection = $this->entities()->getConnection();
        $real = self::getContainer()->get('media.bus');
        $queue = self::getContainer()->get('messenger.transport.async');
        self::assertInstanceOf(MessageBusInterface::class, $real);
        self::assertInstanceOf(DoctrineTransport::class, $queue);
        self::assertSame(0, $queue->getMessageCount());
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::once())->method('dispatch')->willReturnCallback(static function (object $message, array $stamps) use ($real, $connection, $queue, $id, $failCommit): Envelope {
            $sent = $real->dispatch($message, $stamps);
            self::assertTrue($connection->isTransactionActive());
            self::assertSame('ready', $connection->fetchOne('SELECT status FROM media_asset WHERE id = ?', [$id]));
            self::assertSame(1, $queue->getMessageCount());

            if (!$failCommit) {
                throw new \RuntimeException('After insert.');
            }
            $connection->setRollbackOnly();

            return $sent;
        });
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger());
        $job = new ProcessMedia($id);

        try {
            $pipeline($job);
            self::fail('Expected rollback.');
        } catch (\RuntimeException $error) {
            self::assertSame('processing', $connection->fetchOne('SELECT status FROM media_asset WHERE id = ?', [$id]));
            self::assertSame(0, $queue->getMessageCount());

            if ($failCommit) {
                self::assertInstanceOf(CommitFailedRollbackOnly::class, $error->getPrevious());
            } else {
                self::assertSame('After insert.', $error->getPrevious()?->getMessage());
            }
            $envelope = new Envelope($job);
            $failure = new HandlerFailedException($envelope, [$error]);
            $strategy = new RegenerationRetryStrategy();
            self::assertTrue($strategy->isRetryable($envelope, $failure));
            self::assertFalse($strategy->isRetryable($envelope->with(new RedeliveryStamp(2)), $failure));
        }

        self::getContainer()->get('doctrine')->resetManager();
        $this->pipeline = null;
        $this->pipeline()($job);
        $this->pipeline()($job);
        $this->receiveResult($id, 'ready', 'project_gallery');
    }

    public function testExhaustedDeliveryShowsFailureAndCanStillBeRetried(): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $job = new ProcessMedia($id);
        $envelope = new Envelope($job, [new RedeliveryStamp(2)]);
        $error = new HandlerFailedException($envelope, [new ResultQueueFailure(new \RuntimeException('private diagnostic'))]);
        $dispatcher = self::getContainer()->get('event_dispatcher');
        $retry = new WorkerMessageFailedEvent(new Envelope($job), 'media', $error);
        $dispatcher->dispatch($retry);
        self::assertTrue($retry->willRetry());
        $connection = $this->entities()->getConnection();
        self::assertSame('processing', $connection->fetchOne('SELECT status FROM media_asset WHERE id = ?', [$id]));

        $dispatcher->dispatch(new WorkerMessageFailedEvent($envelope, 'media', $error));
        $this->entities()->clear();
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertNotNull($asset);
        self::assertSame('failed', $asset->status);
        self::assertSame(['code' => 'result_unavailable'], $asset->toItem()['error'] ?? null);

        $this->pipeline()($job);
        $this->receiveResult($id, 'ready', null);
        $dispatcher->dispatch(new WorkerMessageFailedEvent($envelope, 'media', $error));
        self::assertSame('ready', $connection->fetchOne('SELECT status FROM media_asset WHERE id = ?', [$id]));
        self::assertNull($connection->fetchOne('SELECT error_code FROM media_asset WHERE id = ?', [$id]));
    }

    public function testDiskReserveReachedAfterQueueingFailsWithASafeCode(): void
    {
        $id = $this->pipeline()->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', origin: 'project_gallery');
        $bus = self::getContainer()->get('media.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger(), PHP_INT_MAX - ImageLimits::BYTES * 8);
        $pipeline(new ProcessMedia($id));
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('failed', $asset->status);
        $this->entities()->clear();
        $reloaded = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $reloaded);
        $this->receiveResult($id, 'failed', 'project_gallery');
        self::assertSame(['code' => 'disk_full'], $reloaded->toItem()['error'] ?? null);
        self::assertDirectoryDoesNotExist($this->storage . '/private/work/' . $id);
        self::assertSame([], glob($this->storage . '/public/*'));
    }

    public function testNonEnglishDefaultAndMetadataArePersistedBeforeDispatch(): void
    {
        $settings = $this->entities()->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        $settings->changeIdentity('Media test', 'de', ['de', 'en'], null, null, null, null, true);
        $folder = new MediaFolder(Uuid::v7()->toRfc4122(), null, 'Destination', new \DateTimeImmutable());
        $this->entities()->persist($folder);
        $this->entities()->flush();
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::once())->method('dispatch')->willReturnCallback(function (object $message) use ($folder): Envelope {
            self::assertInstanceOf(ProcessMedia::class, $message);
            $row = $this->entities()->getConnection()->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$message->id]);
            self::assertIsArray($row);
            self::assertSame('Café.png', $row['filename']);
            self::assertSame(['de' => 'Café'], json_decode($row['title'], true, flags: JSON_THROW_ON_ERROR));
            self::assertSame(filesize(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png'), (int) $row['original_bytes']);
            self::assertSame('image/png', $row['mime']);
            self::assertNotNull($row['uploaded_at']);
            self::assertSame('café café.png', $row['search_text']);
            self::assertSame('café', $row['name_sort']);
            self::assertSame($folder->id, $row['folder_id']);

            return new Envelope($message);
        });
        $pipeline = new MediaPipeline($this->entities(), $bus, new GdConversion(), new MediaWriteLock($this->storage), $this->storage, self::getContainer()->get(SiteBrandReader::class), self::getContainer()->get(Clock::class), StorageRecords::at($this->entities(), $this->storage), self::getContainer()->get(Transaction::class), new \Psr\Log\NullLogger());
        $id = $pipeline->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', 'png', "C:\\untrusted\\Cafe\u{301}\u{202e}.png", $folder->id);
        self::assertFileExists($this->storage . '/private/' . $id . '/original.png');
        self::assertFileExists($this->storage . '/private/' . $id . '/record.json');
        self::assertSame([$this->storage . '/private/' . $id], glob($this->storage . '/private/*'));
    }

    public function testSynchronousIdentityDefaultsAndForeignIdRefusal(): void
    {
        $input = dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png';
        $before = $this->entities()->getRepository(MediaAsset::class)->count([]);
        $id = $this->pipeline()->importAndProcess($input);
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertNotNull($asset);
        self::assertSame('ready', $asset->status);
        self::assertTrue(Uuid::isValid($id));
        $original = file_get_contents($this->storage . '/private/' . $id . '/original.png');

        try {
            $this->pipeline()->importAndProcess($input, plannedId: $id, claim: static function (): never {
                self::fail('A foreign import reached its ownership claim.');
            });
            self::fail('Existing unowned ID was accepted.');
        } catch (\DomainException) {
            self::assertSame($original, file_get_contents($this->storage . '/private/' . $id . '/original.png'));
            self::assertSame($before + 1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        }

        try {
            $this->pipeline()->importAndProcess($input, plannedId: '../invalid', claim: static function (): void {});
            self::fail('Invalid identity was accepted.');
        } catch (\DomainException) {
            self::assertSame($before + 1, $this->entities()->getRepository(MediaAsset::class)->count([]));
        }
    }

    public function testOwnershipClaimFailureRollsBackTheImportAndRetainsNoFiles(): void
    {
        $id = Uuid::v7()->toRfc4122();
        $before = (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM media_asset');

        try {
            $this->pipeline()->importAndProcess(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png', plannedId: $id, claim: static function (): never {
                throw new \DomainException('Ownership commit failed.');
            });
            self::fail('Ownership failure was ignored.');
        } catch (\DomainException $error) {
            self::assertSame('Ownership commit failed.', $error->getMessage());
            self::assertSame($before, (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM media_asset'));
            self::assertDirectoryDoesNotExist($this->storage . '/private/' . $id);
            self::assertSame([], glob($this->storage . '/public/*'));
        }
    }

    public function testConversionUsesSeparateLockStorageAndRetainsTheOriginalLocation(): void
    {
        $directory = $this->storage . '/locks';
        $pipeline = $this->pipeline(lockDirectory: $directory);
        $id = $pipeline->importAndProcess(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
        $asset = $this->entities()->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('ready', $asset->status);
        self::assertSame(0, (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        self::assertFileExists($directory . '/image-' . hash('sha256', $id) . '.lock');
        self::assertFileExists($this->storage . '/private/' . $id . '/original.png');
        self::assertFileDoesNotExist($this->storage . '/private/' . $id . '/lock');
    }

    private function receiveResult(string $id, string $status, ?string $origin): void
    {
        $container = self::getContainer();
        $gallery = $container->get(GallerySubscriber::class);
        self::assertCount(0, $gallery->received, 'No subscriber ran during conversion.');
        $queue = $container->get('messenger.transport.async');
        self::assertInstanceOf(DoctrineTransport::class, $queue);
        self::assertSame(1, $queue->getMessageCount());
        $worker = $container->get('messenger.routable_message_bus');
        self::assertInstanceOf(MessageBusInterface::class, $worker);

        foreach ($queue->get() as $envelope) {
            $worker->dispatch($envelope, [new ReceivedStamp('async')]);
            $queue->ack($envelope);
        }
        self::assertCount(1, $gallery->received);
        self::assertSame(['id' => $id, 'status' => $status, 'origin' => $origin], get_object_vars($gallery->received[0]));
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    private function pipeline(?LoggerInterface $logger = null, ?string $lockDirectory = null): MediaPipeline
    {
        $bus = self::getContainer()->get('media.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);

        if ($logger instanceof LoggerInterface) {
            $this->pipeline = null;
        }

        return $this->pipeline ??= new MediaPipeline(
            $this->entities(),
            $bus,
            new GdConversion(),
            new MediaWriteLock($this->storage, $lockDirectory),
            $this->storage,
            self::getContainer()->get(SiteBrandReader::class),
            self::getContainer()->get(Clock::class),
            StorageRecords::at($this->entities(), $this->storage),
            self::getContainer()->get(Transaction::class),
            $logger ?? new \Psr\Log\NullLogger(),
        );
    }
}
