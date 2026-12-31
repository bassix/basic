<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DiskReserveReached;
use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\ImageConversion;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\MediaRegeneration;
use App\Core\Media\Application\MediaReplacement;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StoragePath;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Stamp\DelayStamp;
use Symfony\Component\Uid\Uuid;

#[AsMessageHandler(bus: 'media.bus', fromTransport: 'media')]
final readonly class MediaRegenerator implements MediaRegeneration, MediaReplacement
{
    public function __construct(
        private EntityManagerInterface $entities,
        #[Autowire(service: 'media.bus')]
        private MessageBusInterface $bus,
        private ImageConversion $converter,
        private MediaWriteLock $writeLock,
        private VerifiedMediaFiles $verified,
        #[Autowire('%app.media_dir%')]
        private string $storage,
        private Clock $clock,
        private int $diskReserve = ImageLimits::RESERVE,
        private ?MediaRecords $records = null,
    ) {
    }

    public function __invoke(RegenerateImage $message): void
    {
        $this->process($message, true);
    }

    /** Internal recovery retains failures for the caller to resume; it never schedules worker retries. */
    public function processSynchronously(RegenerateImage $message): void
    {
        $this->process($message, false);
    }

    public function request(string $id, array $input): array
    {
        if (!is_int($input['version'] ?? null) || $input['version'] < 1 || ['version'] !== array_keys($input)) {
            throw new Rejected(Rejection::Validation);
        }

        return $this->writeLock->run(function () use ($id, $input): array {
            // Read under the writer lock before beginning a transaction. SQLite must not upgrade a read snapshot
            // after an unrelated Messenger queue writer commits; the transaction starts with our first write.
            $asset = $this->fresh($id) ?? throw new NotFoundHttpException();

            if ($asset->trashed) {
                throw new Rejected(Rejection::StateConflict);
            }

            // A document has no previews; its bytes stay unchanged.
            if ('image' !== $asset->kind) {
                throw new Rejected(Rejection::Validation);
            }
            $now = $this->clock->now()->getTimestamp();

            if ($asset->version !== $input['version'] || 'processing' === $asset->status || (in_array($asset->regeneration['status'] ?? null, ['queued', 'processing'], true) && ($asset->regeneration['retryAt'] ?? 0) > $now)) {
                throw new Rejected(Rejection::VersionConflict);
            }

            return $this->entities->getConnection()->transactional(function () use ($asset, $id, $now): array {
                $generation = bin2hex(random_bytes(16));
                $asset->queueRegeneration($generation, $now, retryFailed: true);
                $this->entities->flush();
                $this->bus->dispatch(new RegenerateImage($id, $generation));

                return $asset->toItem();
            });
        });
    }

    public function replace(string $id, int $version, string $path, string $extension, string $operation): array
    {
        return $this->writeLock->run(function () use ($id, $version, $path, $extension, $operation): array {
            $asset = $this->fresh($id) ?? throw new NotFoundHttpException();

            if ($asset->trashed) {
                throw new Rejected(Rejection::StateConflict);
            }

            if (DocumentCheck::claims($extension) !== ('document' === $asset->kind)) {
                throw new Rejected(Rejection::Validation);
            }
            $now = $this->clock->now()->getTimestamp();

            if ($asset->version !== $version || 'processing' === $asset->status || (in_array($asset->regeneration['status'] ?? null, ['queued', 'processing'], true) && ($asset->regeneration['retryAt'] ?? 0) > $now)) {
                throw new Rejected(Rejection::VersionConflict);
            }

            if ('document' === $asset->kind) {
                return $this->replaceDocument($asset, $path, $extension, $operation);
            }
            GdConversion::check($path, $extension);
            $free = disk_free_space($this->storage);

            if (false === $free || $free < $this->diskReserve + ImageLimits::BYTES * 8) {
                throw new DiskReserveReached();
            }
            $bytes = file_get_contents($path, false, null, 0, ImageLimits::BYTES + 1);
            $mime = new \finfo(FILEINFO_MIME_TYPE)->file($path);

            if (false === $bytes || false === $mime) {
                throw new \DomainException('Image replacement rejected.');
            }
            $hash = hash('sha256', $bytes);
            $this->folder('private', $id);
            // Immutable source names make the database switch atomic even if the process is interrupted.
            $original = StoragePath::file($this->storage, 'private', $id, 'original-' . $hash . '.' . OriginalFile::EXTENSIONS[$mime]);
            DurableFile::write($original, $bytes);

            return $this->entities->getConnection()->transactional(function () use ($asset, $id, $now, $hash, $mime, $bytes, $operation): array {
                $generation = bin2hex(random_bytes(16));
                $asset->queueReplacement($generation, $now, $hash, $mime, strlen($bytes));
                $asset->uploadOperation = $operation;
                $this->entities->flush();
                $this->bus->dispatch(new RegenerateImage($id, $generation));

                return $asset->toItem();
            });
        });
    }

    /** @return array<string, mixed> */
    private function replaceDocument(MediaAsset $asset, string $path, string $extension, string $operation): array
    {
        $mime = DocumentCheck::inspect($path, $extension);

        if ($mime !== $asset->mime || 'ready' !== $asset->status) {
            throw new Rejected(Rejection::Validation);
        }
        MediaCapacity::check($this->storage, DocumentCheck::BYTES, $this->diskReserve);
        $bytes = file_get_contents($path, false, null, 0, DocumentCheck::BYTES + 1);

        if (false === $bytes || strlen($bytes) !== filesize($path) || strlen($bytes) > DocumentCheck::BYTES) {
            throw new Rejected(Rejection::Validation);
        }
        $hash = hash('sha256', $bytes);
        $original = StoragePath::file($this->storage, 'private', $asset->id, 'original-' . $hash . '.' . DocumentCheck::EXTENSIONS[$mime]);
        DurableFile::write($original, $bytes);

        if (DocumentCheck::inspect($original, $extension) !== $mime || hash_file('sha256', $original) !== $hash) {
            throw new Rejected(Rejection::Validation);
        }
        $asset->replaceDocument($hash, strlen($bytes));
        $asset->uploadOperation = $operation;
        $this->entities->flush();
        $this->records?->after($this->writeLock, $asset->id);

        return $asset->toItem();
    }

    private function process(RegenerateImage $message, bool $dispatchRetries): void
    {
        if (!Uuid::isValid($message->id) || 1 !== preg_match('/^[a-f0-9]{32}$/D', $message->generation)) {
            return;
        }
        // Serializes duplicate/redelivered workers without blocking metadata, release or deletion during conversion.
        $lock = $this->writeLock->lock('media-regenerate-' . $message->id);
        $lock->acquire(true);
        $generation = 'regeneration-' . $message->generation;
        $files = new Filesystem();
        $cleanup = false;

        try {
            $asset = $this->writeLock->run(function () use ($message): ?MediaAsset {
                $asset = $this->fresh($message->id);

                if (!$asset instanceof MediaAsset || !$asset->regenerationPending($message->generation)) {
                    return null;
                }

                if (!$asset->startRegeneration($message->generation, $this->clock->now()->getTimestamp())) {
                    $asset->failRegeneration($message->generation, 'retry_exhausted', false);
                    $this->entities->flush();

                    return null;
                }
                $this->entities->flush();

                return $asset;
            });

            if (null === $asset) {
                return;
            }
            $input = $this->original($asset);
            [$width, $height] = GdConversion::dimensions($input);
            $free = disk_free_space($this->storage);

            if (false === $free || $free < $this->diskReserve + ImageLimits::BYTES * 8) {
                throw new DiskReserveReached();
            }
            $this->folder('private/work', $message->id);
            $work = $this->folder('private/work', $message->id, $generation);
            $cleanup = true;
            $files->remove($work);
            $files->mkdir($work, 0700);
            $variants = $this->converter->convert($input, $work);
            $checksums = ConvertedVariants::checksums($this->verified, $work, $width, $height, $variants) ?? throw new RegenerationFailure('conversion_invalid');
            // Recheck the retained source after conversion as well; it is never rewritten here.
            $this->original($asset);
            $this->writeLock->run(function () use ($message, $generation, $width, $height, $variants, $checksums, $files): void {
                $current = $this->fresh($message->id);

                if (!$current instanceof MediaAsset || !$current->regenerationPending($message->generation)) {
                    return;
                }

                // Asked before anything is written under `public/`: the previous file and its release stay as they are.
                if ($current->replacementLacksDescription()) {
                    throw new RegenerationFailure('alt_missing');
                }
                $this->original($current);
                $hash = $current->regeneration['replacement']['hash'] ?? $current->hash;
                $profile = ImageProfile::CURRENT . '-' . $hash;
                // Again, because the conversion and the wait for the lock took seconds.
                $work = $this->folder('private/work', $message->id, $generation);

                if ($checksums !== ConvertedVariants::checksums($this->verified, $work, $width, $height, $variants)) {
                    throw new RegenerationFailure('conversion_invalid');
                }
                $this->folder('public', $current->id);
                $destination = $this->folder('public', $current->id, $profile);

                if (is_dir($destination)) {
                    // A profile URL is immutable, including after a previous interrupted activation.
                    if ($checksums !== ConvertedVariants::checksums($this->verified, $destination, $width, $height, $variants)) {
                        throw new RegenerationFailure('profile_conflict');
                    }
                } else {
                    foreach ($variants as $variant) {
                        chmod($work . '/' . $variant['width'] . '.webp', 0644);
                    }
                    $files->mkdir(dirname($destination));
                    chmod($work, 0755);
                    $files->rename($work, $destination);
                }
                // Refresh above preserves concurrent translations/folder edits and explicit release/revoke decisions.
                $this->entities->getConnection()->transactional(function () use ($current, $message, $width, $height, $variants): void {
                    $replacePublic = $current->replacementApproved();
                    $current->activateRegeneration($message->generation, $width, $height, $variants);

                    if ($replacePublic) {
                        $verified = $this->verified->variants($current->id, $current->hash, $current->variants);
                        $current->replaceReleasedVariants($verified, ['schema' => 1, 'kind' => 'replace', 'approval' => 'explicit-admin-replacement', 'time' => $this->clock->now()->format(DATE_ATOM), 'sourceHash' => $current->hash, 'assetVersion' => $current->version, 'profileDigest' => hash('sha256', json_encode($verified, JSON_THROW_ON_ERROR))]);
                    }
                    $this->entities->flush();
                });
                $this->records?->write($current);
            });
        } catch (\Throwable $error) {
            $code = match (true) {
                $error instanceof RegenerationFailure => $error->diagnostic,
                $error instanceof DiskReserveReached  => 'disk_full',
                default                               => 'conversion_failed',
            };
            $this->writeLock->run(function () use ($message, $code, $dispatchRetries): void {
                $asset = $this->fresh($message->id);

                if (!$asset instanceof MediaAsset || !$asset->regenerationPending($message->generation)) {
                    return;
                }
                $this->entities->getConnection()->transactional(function () use ($asset, $message, $code, $dispatchRetries): void {
                    $retry = $asset->failRegeneration($message->generation, $code, $dispatchRetries && in_array($code, ['disk_full', 'conversion_failed'], true));
                    $this->entities->flush();

                    if ($retry && null !== $asset->regeneration) {
                        $this->bus->dispatch($message, [new DelayStamp(1000 * 5 ** ($asset->regeneration['attempts'] - 1))]);
                    }
                });
            }, files: false);
        } finally {
            try {
                if ($cleanup) {
                    $files->remove(StoragePath::entry($this->storage, 'private/work', $message->id, $generation));
                }
            } finally {
                $lock->release();
            }
        }
    }

    private function fresh(string $id): ?MediaAsset
    {
        if (!Uuid::isValid($id) || 0 === $this->entities->getRepository(MediaAsset::class)->count(['id' => $id])) {
            return null;
        }
        $asset = $this->entities->find(MediaAsset::class, $id);

        if (null !== $asset) {
            $this->entities->refresh($asset);
        }

        return $asset;
    }

    private function original(MediaAsset $asset): string
    {
        $hash = $asset->regeneration['replacement']['hash'] ?? $asset->hash;

        try {
            $path = $this->verified->path($asset->id, $hash);
        } catch (NotFoundHttpException) {
            throw new RegenerationFailure('original_missing');
        }

        if (@hash_file('sha256', $path) !== $hash) {
            throw new RegenerationFailure('original_changed');
        }

        try {
            GdConversion::check($path);
        } catch (\DomainException) {
            throw new RegenerationFailure('original_invalid');
        }

        return $path;
    }

    /** A folder of the storage that is real or missing. */
    private function folder(string ...$parts): string
    {
        try {
            return StoragePath::folder($this->storage, ...$parts);
        } catch (\RuntimeException) {
            throw new RegenerationFailure('storage_unavailable');
        }
    }
}
