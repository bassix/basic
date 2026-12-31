<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\DocumentRejected;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Application\ImportDocument;
use App\Core\Media\Application\MediaDefaultTitle;
use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\StoragePath;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/**
 * Stores an allowlisted document next to the images: the bytes unchanged under `private/<id>/original.<ext>` (never public,
 * R-95-44), the name of the client only as sanitized metadata, a storage path made of the generated ID alone. There is
 * nothing to convert, so the asset is `ready` at once and no message is queued.
 */
final readonly class DocumentImport implements ImportDocument
{
    public function __construct(
        private EntityManagerInterface $entities,
        private MediaWriteLock $writeLock,
        #[Autowire('%app.media_dir%')]
        private string $storage,
        private SiteBrandReader $site,
        private Clock $clock,
        private MediaRecords $records,
        private LoggerInterface $logger,
        private int $diskReserve = ImageLimits::RESERVE,
    ) {
    }

    public function import(string $path, ?string $extension = null, ?string $filename = null, ?string $folderId = null): string
    {
        return $this->writeLock->run(fn (): string => $this->importLocked($path, $extension, MediaSearchText::filename($filename ?? $path), $folderId));
    }

    private function importLocked(string $path, ?string $extension, ?string $filename, ?string $folderId): string
    {
        $folder = new FolderLookup($this->entities)->get($folderId);

        // Size and type before the first byte is copied: the cheap checks refuse everything the rest would otherwise store.
        $mime = DocumentCheck::inspect($path, $extension);
        MediaCapacity::check($this->storage, DocumentCheck::BYTES, $this->diskReserve);
        $id = Uuid::v7()->toRfc4122();
        $directory = StoragePath::folder($this->storage, 'private', $id);
        $files = new Filesystem();

        try {
            $files->mkdir($directory, 0700);
            // Bounded copy, then the same checks on the stored copy: a source that changes in between is not trusted.
            $source = fopen($path, 'rb');
            $target = fopen($directory . '/original', 'xb');

            if (false === $source || false === $target) {
                throw new \RuntimeException('Document import failed.');
            }

            try {
                stream_copy_to_stream($source, $target, DocumentCheck::BYTES + 1);
            } finally {
                fclose($source);
                fclose($target);
            }
            chmod($directory . '/original', 0600);
            $mime = DocumentCheck::inspect($directory . '/original', $extension);

            if (!rename($directory . '/original', $directory . '/' . OriginalFile::name($mime))) {
                throw new \RuntimeException('Document import failed.');
            }
            $stored = $directory . '/' . OriginalFile::name($mime);
            $hash = hash_file('sha256', $stored);
            $size = filesize($stored);

            if (false === $hash || false === $size) {
                throw new \RuntimeException('Document metadata unavailable.');
            }
            $asset = new MediaAsset($id, $hash, 'document');
            $asset->folder = $folder;
            $asset->filename = $filename;
            $asset->originalBytes = $size;
            $asset->mime = $mime;
            $asset->uploadedAt = $this->clock->now();

            if ('' !== ($title = MediaDefaultTitle::fromFilename($asset->filename))) {
                $locale = ($this->site)()->defaultLocale ?? throw new \LogicException('Site settings are required for media import.');
                $asset->title = [$locale => $title];
            }
            $asset->markReady();
            $this->entities->wrapInTransaction(function () use ($asset): void {
                $this->entities->persist($asset);
                $this->entities->flush();
            });
        } catch (\Throwable $error) {
            if (!$error instanceof DocumentRejected) {
                MediaImportFailure::logOnce($this->logger, $error);
            }
            $files->remove(StoragePath::entry($this->storage, 'private', $id));

            throw $error;
        }
        // After the cleanup guard: a committed row must never lose its original to a failing record write.
        $this->records->write($asset);

        return $id;
    }
}
