<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaMetadataBackfill;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/** Safe to rerun after migrations: missing originals keep unknown metadata, and known values are preserved. */
final readonly class OriginalMetadataBackfill implements MediaMetadataBackfill
{
    public function __construct(private EntityManagerInterface $entities, private MediaWriteLock $lock, #[Autowire('%app.media_dir%')] private string $storage)
    {
    }

    public function run(): int
    {
        return $this->lock->run(function (): int {
            $after = '';
            $updated = 0;

            do {
                /** @var list<MediaAsset> $assets */
                $assets = $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')
                    ->where('a.id > :after AND (a.originalBytes IS NULL OR a.mime IS NULL)')->setParameter('after', $after)
                    ->orderBy('a.id', 'ASC')->setMaxResults(100)->getQuery()->getResult();

                foreach ($assets as $asset) {
                    $after = $asset->id;

                    if (!Uuid::isValid($asset->id) || null === OriginalFile::find($this->storage, $asset->id, $asset->hash)) {
                        continue;
                    }
                    $path = OriginalFile::path($this->storage, $asset->id, $asset->hash);

                    if (!is_readable($path)) {
                        continue;
                    }
                    $bytes = filesize($path);
                    $mime = new \finfo(FILEINFO_MIME_TYPE)->file($path);

                    if (false === $bytes || false === $mime) {
                        continue;
                    }
                    $asset->originalBytes ??= $bytes;
                    $asset->mime ??= $mime;
                    $asset->incrementVersion();
                    ++$updated;
                }
                $this->entities->flush();
                // This use case is console-only; release each batch instead of retaining the whole library.
                $this->entities->clear();
            } while (100 === count($assets));

            return $updated;
        });
    }
}
