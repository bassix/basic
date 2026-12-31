<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DiskReserveReached;
use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\ImportImage;
use App\Core\Media\Application\MediaDefaultTitle;
use App\Core\Media\Application\MediaProcessed;
use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LockFile;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\Event\WorkerMessageFailedEvent;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\BusNameStamp;
use Symfony\Component\Uid\Uuid;

#[AsMessageHandler(bus: 'media.bus', fromTransport: 'media')]
final readonly class MediaPipeline implements ImportImage
{
    public function __construct(
        private EntityManagerInterface $entities,
        #[Autowire(service: 'media.bus')]
        private MessageBusInterface $bus,
        private ImageConversion $converter,
        private MediaWriteLock $writeLock,
        #[Autowire('%app.media_dir%')]
        private string $storage,
        private SiteBrandReader $site,
        private Clock $clock,
        private MediaRecords $records,
        private Transaction $transaction,
        private LoggerInterface $logger,
        private int $diskReserve = ImageLimits::RESERVE,
    ) {
    }

    public function __invoke(ProcessMedia $message): void
    {
        $this->process($message, true);
    }

    /** Fixtures run locally and must leave the queues untouched. */
    public function processSynchronously(ProcessMedia $message): void
    {
        $this->process($message, false);
    }

    public function import(string $path, ?string $extension = null, ?string $filename = null, ?string $folderId = null, ?string $origin = null): string
    {
        if (null !== $origin && 1 !== preg_match('/^[a-z][a-z0-9_]{0,31}$/D', $origin)) {
            throw new \DomainException('A module id is required for the image origin.');
        }

        return $this->writeLock->run(fn (): string => $this->importLocked($path, $extension, $filename ?? MediaSearchText::filename($path), $folderId, true, origin: $origin));
    }

    /**
     * Imports and converts in this process without queueing a ProcessMedia message, so a running media worker never sees
     * the asset and cannot convert it a second time (the demo loader, #985). Conversion failures end as `failed`, like
     * in the worker. Internal planned IDs require a claim callback that persists ownership in the import transaction;
     * this pair is never forwarded from a public upload API.
     */
    public function importAndProcess(string $path, ?string $extension = null, ?string $filename = null, ?string $folderId = null, ?string $plannedId = null, ?\Closure $claim = null): string
    {
        $id = $this->writeLock->run(fn (): string => $this->importLocked($path, $extension, $filename ?? MediaSearchText::filename($path), $folderId, false, $plannedId, $claim));
        $this->processSynchronously(new ProcessMedia($id));

        return $id;
    }

    // Messenger decides on retries at priority 100. A rollback may have closed the entity manager.
    #[AsEventListener(priority: -50)]
    public function onFailure(WorkerMessageFailedEvent $event): void
    {
        $job = $event->getEnvelope()->getMessage();

        if (!$job instanceof ProcessMedia || $event->willRetry() || !ResultQueueFailure::caused($event->getThrowable())) {
            return;
        }

        try {
            // A concurrent completion or deletion wins. Do not send a result through the broken queue.
            $this->writeLock->run(fn (): int|string => $this->entities->getConnection()->executeStatement(
                "UPDATE media_asset SET status = 'failed', error_code = 'result_unavailable' WHERE id = ? AND status = 'processing'",
                [$job->id],
                [\Doctrine\DBAL\ParameterType::STRING],
            ), files: false);
        } catch (\Throwable) {
            // Keep the original message available to the failure transport even when the database is down.
            $this->logger->error('Could not record the image result delivery failure.');
        }
    }

    private function pending(MediaAsset $asset): bool
    {
        // A retry from the failed transport may still deliver the result unless staff started regeneration.
        return 'processing' === $asset->status
            || ('failed' === $asset->status && 'result_unavailable' === $asset->errorCode && null === $asset->regeneration);
    }

    private function process(ProcessMedia $message, bool $notify): void
    {
        $asset = $this->entities->find(MediaAsset::class, $message->id);

        if (null === $asset || !$this->pending($asset)) {
            return;
        }
        $files = new Filesystem();
        $lock = false;
        $locked = false;

        try {
            // Both paths are checked before the first file operation, and again before each step that moves or removes files:
            // the wait for the lock and the conversion take seconds. What is wrong here ends as a failed asset too.
            StoragePath::folder($this->storage, 'private/work', $asset->id);
            StoragePath::folder($this->storage, 'public', $asset->id);
            $lock = LockFile::open($this->writeLock->imageLockPath($asset->id));
            $locked = false !== $lock && flock($lock, LOCK_EX);

            if (!$locked) {
                throw new \RuntimeException('Image lock unavailable.');
            }
            $this->entities->refresh($asset);

            if (!$this->pending($asset)) {
                return;
            }
            $this->reserve();
            $work = StoragePath::folder($this->storage, 'private/work', $asset->id);
            $files->remove($work);
            $files->mkdir($work, 0700);
            $input = OriginalFile::path($this->storage, $asset->id, $asset->hash);
            [$width, $height] = GdConversion::dimensions($input);

            $variants = $this->converter->convert($input, $work);
            $verified = new VerifiedMediaFiles($this->storage);
            $checksums = $this->checksums($verified, $work, $width, $height, $variants);
            $this->writeLock->run(function () use ($asset, $variants, $files, $width, $height, $verified, $checksums, $notify): void {
                $this->entities->refresh($asset);

                if (!$this->pending($asset)) {
                    return;
                }
                $work = StoragePath::folder($this->storage, 'private/work', $asset->id);
                $destination = StoragePath::folder($this->storage, 'public', $asset->id, ImageProfile::CURRENT . '-' . $asset->hash);

                // The files of the conversion, unchanged since then, and an original that is still one.
                if ($checksums !== $this->checksums($verified, $work, $width, $height, $variants)) {
                    throw new \RuntimeException('The files of the conversion have changed.');
                }

                if (null === OriginalFile::find($this->storage, $asset->id, $asset->hash)) {
                    throw new \RuntimeException('The original is not there any more.');
                }
                $this->removeInterrupted($verified, $destination, $checksums, $width, $height, $variants);
                [$asset->width, $asset->height] = [$width, $height];

                foreach ($variants as $variant) {
                    chmod($work . '/' . $variant['width'] . '.webp', 0644);
                    $asset->addVariant($variant['width'], $variant['height'], $variant['bytes'], ImageProfile::CURRENT);
                }
                $files->mkdir(dirname($destination));

                if (!is_dir($destination)) {
                    chmod($work, 0755);
                    $files->rename($work, $destination);
                }
                $asset->markReady();
                $this->finish($asset, $notify);
            });
        } catch (\Throwable $error) {
            // A failed commit or enqueue rolls back the result. Never report that as a conversion failure.
            if ('ready' === $asset->status) {
                throw $error;
            }

            if ($error instanceof DiskReserveReached) {
                $code = 'disk_full';
            } else {
                MediaImportFailure::logOnce($this->logger, $error);
                $code = $error instanceof \DomainException ? 'image_invalid' : 'processing_unavailable';
            }
            $this->writeLock->run(function () use ($asset, $code, $notify): void {
                // A concurrent deletion or a worker that already finished wins.
                if (0 === $this->entities->getRepository(MediaAsset::class)->count(['id' => $asset->id])) {
                    $this->entities->detach($asset);

                    return;
                }
                $this->entities->refresh($asset);

                if ($this->pending($asset)) {
                    $asset->markFailed($code);
                    $this->finish($asset, $notify);
                }
            }, files: false);
        } finally {
            // Without the lock the folder can be the one of another worker.
            if ($locked) {
                $this->removeWork($files, $asset->id);
            }

            if (false !== $lock) {
                fclose($lock);
            }
        }
    }

    private function finish(MediaAsset $asset, bool $notify): void
    {
        if (!$notify) {
            $this->entities->flush();

            return;
        }

        try {
            $this->transaction->runWriting(function () use ($asset): void {
                $this->entities->flush();
                // Messenger routes to async. On receipt use the ordinary event bus, which allows zero subscribers.
                $event = new MediaProcessed($asset->id, 'ready' === $asset->status ? 'ready' : 'failed', $asset->origin);
                $this->bus->dispatch($event, [new BusNameStamp('event.bus')]);
            });
        } catch (\Throwable $error) {
            throw new ResultQueueFailure($error);
        }
    }

    private function importLocked(string $path, ?string $extension, ?string $filename, ?string $folderId, bool $queue, ?string $plannedId = null, ?\Closure $claim = null, ?string $origin = null): string
    {
        $folder = new FolderLookup($this->entities)->get($folderId);

        if (!stream_is_local($path) || !is_file($path) || is_link($path)) {
            throw new \DomainException('A local image file is required.');
        }
        $this->reserve();
        $id = $plannedId ?? Uuid::v7()->toRfc4122();

        // Only internal synchronous imports can claim a planned identity, in the imported row's transaction.
        if ((null === $plannedId) !== (!$claim instanceof \Closure) || (null !== $plannedId && ($queue || 36 !== \strlen($id) || !Uuid::isValid($id) || $id !== strtolower($id)))) {
            throw new \DomainException('Invalid synchronous import identity.');
        }

        $work = StoragePath::entry($this->storage, 'private/work', $id);
        $directory = StoragePath::entry($this->storage, 'private', $id);
        $public = StoragePath::entry($this->storage, 'public', $id);
        $tombstone = StoragePath::entry($this->storage, 'private', MediaRecords::TOMBSTONES, $id . '.json');
        // Only the internal planned import may supply its input from its own otherwise empty work directory.
        $contents = is_dir($work) ? scandir($work) : false;
        $plannedInput = null !== $plannedId && $path === $work . '/input.png' && false !== $contents && ['input.png'] === array_values(array_diff($contents, ['.', '..']));

        if (null !== $this->entities->find(MediaAsset::class, $id) || file_exists($directory) || is_link($directory) || file_exists($public) || is_link($public) || (file_exists($work) && !$plannedInput) || is_link($work) || file_exists($tombstone) || is_link($tombstone)) {
            throw new \DomainException('Media import identity is already occupied.');
        }
        $files = new Filesystem();

        try {
            $files->mkdir($directory, 0700);
            $bytes = @file_get_contents($path, false, null, 0, ImageLimits::BYTES + 1);

            if (false === $bytes || false === file_put_contents($directory . '/original', $bytes)) {
                throw new \RuntimeException('Image import failed.');
            }
            $hash = hash('sha256', $bytes);
            unset($bytes);
            GdConversion::check($directory . '/original', $extension ?? MediaSearchText::extension($path));
            // The detected type, never the client's name, decides the extension of the retained original.
            $mime = new \finfo(FILEINFO_MIME_TYPE)->file($directory . '/original');

            if (false === $mime || !rename($directory . '/original', $directory . '/' . OriginalFile::name($mime))) {
                throw new \RuntimeException('Image import failed.');
            }
            $asset = new MediaAsset($id, $hash, origin: $origin);
            $asset->folder = $folder;
            $asset->filename = MediaSearchText::filename($filename);
            $size = filesize($directory . '/' . OriginalFile::name($mime));

            if (false === $size) {
                throw new \RuntimeException('Image metadata unavailable.');
            }
            $asset->originalBytes = $size;
            $asset->mime = $mime;
            $asset->uploadedAt = $this->clock->now();

            if ('' !== ($title = MediaDefaultTitle::fromFilename($asset->filename))) {
                $locale = ($this->site)()->defaultLocale ?? throw new \LogicException('Site settings are required for media import.');
                $asset->title = [$locale => $title];
            }
            // No alt text is written here (#2598): the words of a file name are no description of a picture. The form
            // offers them as a suggestion, and only an editor or a content set makes them an alt text.
            $this->transaction->runWriting(function () use ($id, $asset, $queue, $claim): void {
                $this->entities->persist($asset);
                $claim?->__invoke();
                // The queue transport observes the complete metadata inside this same transaction.
                $this->entities->flush();

                if ($queue) {
                    $this->bus->dispatch(new ProcessMedia($id));
                }
            });
        } catch (\Throwable $error) {
            if (!$error instanceof \DomainException) {
                MediaImportFailure::logOnce($this->logger, $error);
            }
            $files->remove(StoragePath::entry($this->storage, 'private', $id));

            throw $error;
        }
        // After the cleanup guard: a committed row must never lose its original to a failing record write.
        $this->records->write($asset);

        return $id;
    }

    /**
     * A profile folder that is there already comes from an interrupted publication. The asset was never ready, so nobody
     * knows its address. Equal files stay; a newer image library makes other ones, and then the new conversion counts.
     *
     * @param array<int, string>                               $checksums
     * @param list<array{width: int, height: int, bytes: int}> $variants
     */
    private function removeInterrupted(VerifiedMediaFiles $files, string $destination, array $checksums, int $width, int $height, array $variants): void
    {
        StoragePath::folder($destination);

        if (!is_dir($destination) || $checksums === ConvertedVariants::checksums($files, $destination, $width, $height, $variants)) {
            return;
        }

        $names = @scandir($destination);

        if (false === $names) {
            throw new \RuntimeException('The folder of an interrupted publication cannot be read.');
        }

        foreach (array_diff($names, ['.', '..']) as $name) {
            StoragePath::file($destination, $name);
        }
        new Filesystem()->remove($destination);
    }

    /** After a failure this can fail for the same reason, which is logged already: the state of the asset stays right. */
    private function removeWork(Filesystem $files, string $id): void
    {
        try {
            $files->remove(StoragePath::entry($this->storage, 'private/work', $id));
        } catch (\RuntimeException) {
            $this->logger->error('Media cleanup required.', ['event' => 'media_cleanup_failed', 'assetId' => $id]);
        }
    }

    /** @param list<array{width: int, height: int, bytes: int}> $variants
     * @return array<int, string> */
    private function checksums(VerifiedMediaFiles $files, string $folder, int $width, int $height, array $variants): array
    {
        return ConvertedVariants::checksums($files, $folder, $width, $height, $variants) ?? throw new \RuntimeException('The converted files are not the expected ones.');
    }

    private function reserve(): void
    {
        MediaCapacity::check($this->storage, ImageLimits::BYTES * 8, $this->diskReserve);
    }
}
