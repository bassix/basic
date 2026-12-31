<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Application\ProcessMedia;
use App\Core\Media\Application\RegenerateImage;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;

/** Internal, protected media only. Reservations own directories; atomic row receipts own committed imports.
 * @phpstan-import-type Entry from QaVolumePlan */
final readonly class QaVolumeMedia
{
    public function __construct(private EntityManagerInterface $entities, private Trees $trees, private MediaWriteLock $lock, private MediaPipeline $pipeline, private MediaRegenerator $regenerator, private MediaAdmin $admin, private VerifiedMediaFiles $verified, #[Autowire('%app.media_dir%')] private string $storage)
    {
    }

    public function preflight(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        foreach ($plan->inventories()['folder'] as $index => $row) {
            if ('complete' !== $progress->state($row['key'])) {
                $this->folderFree($plan, $row, $index);
            }
        }

        foreach ($plan->inventories()['asset'] as $row) {
            if ('complete' !== $progress->state($row['key'])) {
                $this->check($row, $progress);
            }
        }
    }

    public function load(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        foreach ($plan->inventories()['folder'] as $index => $row) {
            if ('complete' === $progress->state($row['key'])) {
                continue;
            }
            $this->lock->run(fn () => $this->trees->run(MediaFolder::TREE, fn () => $progress->database($row['key'], function () use ($plan, $row, $index): void {
                $this->folderFree($plan, $row, $index);
                $parent = isset($row['links']['folder']) ? $this->entities->find(MediaFolder::class, $row['links']['folder']) : null;

                if (isset($row['links']['folder']) && !$parent instanceof MediaFolder) {
                    throw new \DomainException('QA volume refused: owned media parent is missing.');
                }
                $this->trees->insertChild(MediaFolder::TREE, $row['id'], $parent?->id);
                $this->entities->persist(new MediaFolder($row['id'], $parent, $plan->labels('folder', $index + 1)['en'], $plan->anchor));
            })));
        }

        foreach ($plan->inventories()['asset'] as $index => $row) {
            if ('complete' === $progress->state($row['key'])) {
                continue;
            }
            $this->lock->run(function () use ($plan, $progress, $row, $index): void {
                if ($this->check($row, $progress)) {
                    $progress->database($row['key'], static function (): void {});

                    return;
                }
                $input = StoragePath::file($this->storage, 'private/work', $row['id'], 'input.png');
                $progress->filesystem($row['key'], function () use ($plan, $row, $index, $input): void {
                    $asset = $this->entities->find(MediaAsset::class, $row['id']);
                    $recover = $asset instanceof MediaAsset;

                    if (!$asset instanceof MediaAsset) {
                        // An interrupted pre-commit import has no row receipt. Its durable reservation owns only
                        // this otherwise empty directory, never a foreign committed row with matching bytes.
                        new Filesystem()->remove(StoragePath::entry($this->storage, 'private', $row['id']));
                        new Filesystem()->mkdir(\dirname($input), 0700);
                        $image = imagecreatetruecolor(96, 32);
                        imagefill($image, 0, 0, 0xE6F0FA);
                        imagestring($image, 5, 4, 8, sprintf('QA %03d', $index + 1), 0x14283C);

                        if (!imagepng($image, $input)) {
                            throw new \RuntimeException('QA image input unavailable.');
                        }
                        $this->pipeline->importAndProcess($input, 'png', sprintf('qa-%03d.png', $index + 1), $row['links']['folder'], $row['id'], function () use ($row): void {
                            $this->entities->persist(new FixtureLoad($this->receipt($row['id'])));
                        });
                        $asset = $this->entities->find(MediaAsset::class, $row['id']);
                    }

                    if (!$asset instanceof MediaAsset) {
                        throw new \RuntimeException('QA import did not retain its asset.');
                    }
                    $this->original($asset);

                    if ('processing' === $asset->status) {
                        $this->pipeline->processSynchronously(new ProcessMedia($asset->id));
                    } elseif ($recover && 'failed' === $asset->status) {
                        $generation = $asset->regeneration['generation'] ?? '';

                        // The receipt and original were verified under the writer lock. Resume a generation
                        // persisted before interruption instead of queuing against the fixed profile anchor.
                        if (!$asset->regenerationPending($generation)) {
                            $generation = bin2hex(random_bytes(16));
                            $asset->queueRegeneration($generation, $plan->anchor->getTimestamp());
                            $this->entities->flush();
                        }
                        $this->regenerator->processSynchronously(new RegenerateImage($asset->id, $generation));
                    }

                    if ('ready' !== $asset->status || [] === $asset->variants) {
                        throw new \RuntimeException('QA image conversion is incomplete.');
                    }
                    $this->original($asset);
                    $this->verified->variants($asset->id, $asset->hash, $asset->variants);

                    // The key, metadata and provenance commit together; operator edits survive interruption.
                    if ($asset->key === $row['data']['mediaKey']) {
                        return;
                    }
                    $patch = ['version' => $asset->version, 'key' => $row['data']['mediaKey']];

                    foreach (['title', 'alt', 'caption'] as $field) {
                        $patch[$field] = (object) array_map(static fn (array $copy): string => $copy[$field], $plan->metadata('asset', $index + 1));
                    }
                    $this->entities->wrapInTransaction(function () use ($asset, $patch): void {
                        $this->entities->persist(new FixtureLoad($this->metadataReceipt($asset->id)));
                        $this->admin->importFixtureMetadata($asset->id, $patch);
                    });
                }, function () use ($row): void {
                    new Filesystem()->remove(StoragePath::entry($this->storage, 'private/work', $row['id']));
                });
            });
        }
    }

    /** @param Entry $row */
    private function check(array $row, QaVolumeReadProgress $progress): bool
    {
        $asset = $this->entities->find(MediaAsset::class, $row['id']);
        $keyed = $this->entities->getRepository(MediaAsset::class)->findOneBy(['key' => $row['data']['mediaKey']]);
        $owned = null !== $this->entities->find(FixtureLoad::class, $this->receipt($row['id']));
        $metadataCommitted = null !== $this->entities->find(FixtureLoad::class, $this->metadataReceipt($row['id']));
        $reserved = 'in-progress' === $progress->state($row['key']);
        // Above these entries nothing may be a link; a link in their own place is a foreign path and refused below.
        $directory = StoragePath::entry($this->storage, 'private', $row['id']);
        $public = StoragePath::entry($this->storage, 'public', $row['id']);
        $tombstone = StoragePath::entry($this->storage, 'private/tombstones', $row['id'] . '.json');

        // An import receipt plus its reservation proves ownership; a tombstone records operator deletion.
        // Do not recreate the row or remove the tombstone, even while normal erasure cleanup is pending.
        if ($owned && $reserved && !$asset instanceof MediaAsset && is_file($tombstone) && !is_link($tombstone)) {
            return true;
        }

        if ($owned && $reserved && $asset instanceof MediaAsset && (null !== $asset->releasedProfile || $asset->folder?->id !== $row['links']['folder'] || (($metadataCommitted || null !== $asset->key) && $asset->key !== $row['data']['mediaKey']))) {
            throw new \DomainException('QA volume refused: interrupted owned asset was released, moved or rekeyed. Restore its protected state and original QA folder/key, or delete it through Media and rerun.');
        }

        foreach (['private/work/' . $row['id'], 'private/work/' . $row['id'] . '/input.png', 'public/' . $row['id']] as $path) {
            $entry = StoragePath::entry($this->storage, $path);

            if (is_link($entry) || (!$reserved && file_exists($entry))) {
                throw new \DomainException('QA volume refused: unowned media path.');
            }
        }

        if (($keyed instanceof MediaAsset && $keyed->id !== $row['id']) || ($asset instanceof MediaAsset && (!$owned || !$reserved)) || ($owned && !$asset instanceof MediaAsset) || is_link($directory) || file_exists($tombstone) || is_link($tombstone)) {
            throw new \DomainException('QA volume refused: media identity collision.');
        }

        if ($asset instanceof MediaAsset) {
            $this->original($asset);
        } elseif (file_exists($directory) || file_exists($public)) {
            if (!$reserved || !is_dir($directory) || file_exists($public)) {
                throw new \DomainException('QA volume refused: unowned media directory.');
            }

            foreach (new \FilesystemIterator($directory) as $file) {
                if (!$file instanceof \SplFileInfo || $file->isLink() || !$file->isFile() || !\in_array($file->getFilename(), ['original', 'original.png'], true)) {
                    throw new \DomainException('QA volume refused: ambiguous interrupted import.');
                }
            }
        }

        return false;
    }

    private function original(MediaAsset $asset): void
    {
        $path = $this->verified->path($asset->id, $asset->hash);
        $facts = $this->verified->inspect($path);

        if ('image' !== $asset->kind || $facts['checksum'] !== $asset->hash || $facts['bytes'] !== $asset->originalBytes || $facts['mime'] !== $asset->mime || [96, 32] !== GdConversion::dimensions($path)) {
            throw new \DomainException('QA volume refused: interrupted original changed.');
        }
    }

    /** @param Entry $row */
    private function folderFree(QaVolumePlan $plan, array $row, int $index): void
    {
        $repository = $this->entities->getRepository(MediaFolder::class);

        if (null !== $repository->find($row['id']) || null !== $repository->findOneBy(['parentScope' => $row['links']['folder'] ?? 'root', 'nameLower' => mb_strtolower($plan->labels('folder', $index + 1)['en'])]) || false !== $this->entities->getConnection()->fetchOne('SELECT id FROM tree_node WHERE id = ?', [$row['id']])) {
            throw new \DomainException('QA volume refused: folder identity collision.');
        }
    }

    private function receipt(string $id): string
    {
        return 'qa-media-' . substr(hash('sha256', $id), 0, 40);
    }

    private function metadataReceipt(string $id): string
    {
        return 'metadata-' . $this->receipt($id);
    }
}
