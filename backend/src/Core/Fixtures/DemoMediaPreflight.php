<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Application\DocumentCheck;
use App\Core\Media\Application\ImageLimits;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaCapacity;
use App\Core\Shared\Application\StoragePath;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;

/** Use the importer's capacity/type/size checks and bounded decoder before any set record is changed (R-95-40..45). */
final readonly class DemoMediaPreflight
{
    public function __construct(
        private GdConversion $converter,
        // The media pipeline's own work area: writable on the media volume while the project var is read-only (#2067).
        #[Autowire('%app.media_dir%/private/work')]
        private string $temporary,
        private EntityManagerInterface $entities,
        private FolderLookup $folders,
        #[Autowire('%app.media_dir%')]
        private string $storage,
        private int $diskReserve = ImageLimits::RESERVE,
    ) {
    }

    public function check(DemoSet $set): void
    {
        $this->checkFolders($set);
        $files = new Filesystem();
        $name = 'set-preflight-' . bin2hex(random_bytes(12));

        try {
            foreach ($set->mediaItems() as $item) {
                $work = StoragePath::folder($this->temporary, $name);
                $files->mkdir($work, 0700);

                try {
                    foreach (['alt', 'title', 'caption'] as $field) {
                        foreach ($item[$field] as $value) {
                            if (!mb_check_encoding($value, 'UTF-8') || mb_strlen($value) > 500 || 1 === preg_match('/[\x00-\x1f\x7f]/', $value)) {
                                throw new \DomainException('Invalid media metadata.');
                            }
                        }
                    }

                    if (isset($set->archives[$item['id']])) {
                        MediaCapacity::check($this->storage, DocumentCheck::BYTES, $this->diskReserve);
                        $path = $work . '/archive.tgz';
                        $files->dumpFile($path, DemoArchives::bytes($set->archives[$item['id']]['files']));
                        DocumentCheck::inspect($path, 'gz');
                    } else {
                        MediaCapacity::check($this->storage, ImageLimits::BYTES * 8, $this->diskReserve);
                        $path = $item['file'];

                        if (!stream_is_local($path) || !is_file($path) || is_link($path)) {
                            throw new \DomainException('A local image file is required.');
                        }
                        GdConversion::check($path, pathinfo($path, \PATHINFO_EXTENSION));
                        $this->converter->convert($path, $work);
                    }
                } catch (\DomainException $error) {
                    throw new \RuntimeException('Set media ' . $item['id'] . ' is invalid; nothing was changed.', $error->getCode(), previous: $error);
                } finally {
                    $files->remove(StoragePath::entry($this->temporary, $name));
                }
            }
        } finally {
            $files->remove(StoragePath::entry($this->temporary, $name));
        }
    }

    /** Simulate all folder creations, including shared new prefixes, against the writer's names and limits. */
    private function checkFolders(DemoSet $set): void
    {
        $repository = $this->entities->getRepository(MediaFolder::class);
        $count = $repository->count([]);
        $planned = [];

        foreach ($set->mediaItems() as $item) {
            $parent = null;
            $depth = -1;

            foreach (null === $item['folder'] ? [] : explode('/', $item['folder']) as $name) {
                $scope = $parent ?? 'root';

                try {
                    $candidate = new MediaFolder($set->uuid('folder', $scope . ':' . $name), null, $name, new \DateTimeImmutable('@0'));
                } catch (\DomainException $error) {
                    $message = 'Set media ' . $item['id'] . ' has an invalid folder; nothing was changed.';

                    throw new \RuntimeException($message, $error->getCode(), previous: $error);
                }
                $key = $scope . ':' . $candidate->nameLower;

                if (isset($planned[$key])) {
                    ['id' => $parent, 'depth' => $depth] = $planned[$key];

                    continue;
                }
                $existing = $repository->findOneBy(['parentScope' => $scope, 'nameLower' => $candidate->nameLower]);

                if ($existing instanceof MediaFolder) {
                    $parent = $existing->id;
                    $depth = $this->folders->position($existing)['depth'];

                    continue;
                }

                if ($count >= MediaFolder::MAX_FOLDERS || $depth >= MediaFolder::MAX_DEPTH) {
                    throw new \RuntimeException('Set media ' . $item['id'] . ' folder exceeds a limit; nothing was changed.');
                }
                ++$count;
                ++$depth;
                $parent = $candidate->id;
                $planned[$key] = ['id' => $parent, 'depth' => $depth];
            }
        }
    }
}
