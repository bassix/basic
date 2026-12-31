<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Media\Application\ImportDocument;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaFolders;
use App\Core\Media\Application\MediaKeys;
use App\Core\Media\Application\MediaRelease;
use App\Core\Media\Application\MediaReleaseRules;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Filesystem\Filesystem;

/**
 * The demo images go through the real media pipeline: import, conversion into the variants, key and alt texts, and the
 * explicit release that makes an image public. Media of a set is recognised by its key `demo-<set>-<content>`; other media
 * is never read or changed. An existing image with the same key and the same bytes is kept; a changed image is replaced
 * only when the caller allows it (overwrite). An image is converted in the loader's own process and never queued, so a
 * running media worker cannot touch it; a leftover of an earlier failed run (same key, same bytes, not ready) is repaired
 * by replacing it, without overwrite.
 */
final readonly class DemoMedia
{
    /** @param iterable<MediaUsageProvider> $usages */
    public function __construct(
        private EntityManagerInterface $entities,
        private MediaPipeline $pipeline,
        private MediaAdmin $admin,
        private MediaRelease $release,
        private MediaFolders $folders,
        private MediaKeys $keys,
        #[AutowireIterator('app.media_usage')]
        private iterable $usages,
        private ImportDocument $documents,
        // The media pipeline's own work area: writable on the media volume while the project var is read-only (#2067).
        #[Autowire('%app.media_dir%/private/work')]
        private string $temporary,
        private DemoSetReport $report,
        private DemoMediaPreflight $preflight,
        private SetLanguages $languages = new SetLanguages(),
    ) {
    }

    public function validate(DemoSet $set): void
    {
        $this->preflight->check($set);
    }

    /**
     * IDs of the media under the keys of the set that the set itself created on an earlier load (a receipt per image), also
     * when no content uses them, for example an image that a code page reads by key. An editor's upload is never listed.
     *
     * @return list<string>
     */
    public function created(DemoSet $set): array
    {
        $ids = [];

        foreach ($set->mediaItems() as $content) {
            $asset = $this->asset($set->mediaKey($content['id']));

            if ($asset instanceof MediaAsset && null !== $this->entities->find(FixtureLoad::class, $this->receipt($set, $asset->id))) {
                $ids[] = $asset->id;
            }
        }

        return $ids;
    }

    /**
     * Refuses before anything is removed when media with a key of the set exists and is neither the same image nor owned,
     * or when an image the load would replace is still used by content that is not the set's own (#1232): the removal of
     * an image in use would otherwise stop the overwrite halfway.
     *
     * @param list<string> $owned
     * @param list<string> $contentIds model-owned page and content IDs; empty uses the legacy derivation
     *
     * @throws \RuntimeException
     */
    public function assertKeysFree(DemoSet $set, bool $replace, array $owned, array $contentIds = []): void
    {
        foreach ($set->mediaItems() as $content) {
            if (1 !== preg_match('/^[a-z0-9][a-z0-9_-]{0,99}$/D', $set->mediaKey($content['id']))) {
                throw new \RuntimeException('A generated set media key exceeds its limit; nothing was changed.');
            }
            $hash = $this->hash($set, $content['id'], $content['file']);

            if (null !== $set->declaredKey($content['id']) && !$this->keys->declares($set->declaredKey($content['id']))) {
                throw new \RuntimeException('The media key ' . $set->declaredKey($content['id']) . ' of the set is not declared in config/media-keys.yaml or config/project/media-keys.yaml; nothing was changed.');
            }
            $asset = $this->asset($set->mediaKey($content['id']));

            if ($asset instanceof MediaAsset && $asset->trashed) {
                $message = 'Media with the key ' . $set->mediaKey($content['id']) . ' is trashed; ';

                throw new \RuntimeException($message . 'restore it before loading the set; nothing was changed.');
            }

            if ($asset instanceof MediaAsset && !$this->repairable($asset, $hash) && ($asset->hash !== $hash || 'ready' !== $asset->status) && (!$replace || !\in_array($asset->id, $owned, true))) {
                throw new \RuntimeException('Media with the key ' . $set->mediaKey($content['id']) . ' exists and does not belong to this set; nothing was changed.');
            }

            if ($asset instanceof MediaAsset && ($asset->hash !== $hash || 'ready' !== $asset->status)) {
                $this->assertNotUsedElsewhere($set, $asset, $contentIds);
            }
        }
    }

    /**
     * @param list<string> $owned IDs of media that the set owns (images of its demo posts, read by the loader before a replacement)
     *
     * @return array<string, string> content ID → media ID of the ready, released image
     *
     * @throws \RuntimeException when an image of the key belongs to somebody else, does not become ready or cannot be released
     */
    public function ensure(DemoSet $set, bool $replace, array $owned = []): array
    {
        $ids = [];

        foreach ($set->mediaItems() as $content) {
            $file = $content['file'];
            $hash = $this->hash($set, $content['id'], $file);
            $asset = $this->asset($set->mediaKey($content['id']));
            $previous = [
                'folder'  => $asset?->folder?->id,
                'alt'     => $asset->alt ?? [],
                'title'   => $asset->title ?? [],
                'caption' => $asset->caption ?? [],
            ];
            $folderId = $this->folder($set, $content['folder']);
            $superseded = null;
            $replacement = new DemoMediaReplacement($this->entities, $this->admin);

            if ($asset instanceof MediaAsset && ($asset->hash !== $hash || 'ready' !== $asset->status)) {
                // Keep the old bytes and key usable while the replacement is converted and released.
                if (!$this->repairable($asset, $hash) && (!$replace || !\in_array($asset->id, $owned, true))) {
                    throw new \RuntimeException('Media with the key ' . $set->mediaKey($content['id']) . ' exists and does not belong to this set; nothing was changed.');
                }
                $superseded = $asset->id;
                $replacement->stage($set, $superseded);
                $asset = $replacement->staged($set, $hash);
            }

            if (!$asset instanceof MediaAsset) {
                $id = isset($set->archives[$content['id']]) ? $this->importArchive($set, $content['id'], $folderId) : $this->pipeline->importAndProcess($file, pathinfo($file, \PATHINFO_EXTENSION), basename($file), $folderId);
                $this->entities->clear();
                $asset = $this->entities->find(MediaAsset::class, $id);

                if ($asset instanceof MediaAsset) {
                    $this->entities->persist(new FixtureLoad($this->receipt($set, $asset->id)));
                    $this->entities->flush();
                }
            }

            if (!$asset instanceof MediaAsset || 'ready' !== $asset->status || ('image' === $asset->kind && [] === $asset->variants)) {
                throw new \RuntimeException('Demo media did not become ready.');
            }
            $patch = ['version' => $asset->version, 'folderId' => $folderId];
            $cleared = null !== $previous['folder'] && null === $folderId ? ['folder'] : [];

            foreach (['alt', 'title', 'caption'] as $field) {
                $value = $content[$field] + $this->languages->protectedValues($previous[$field]);
                $omitted = array_diff(array_keys($asset->{$field}), array_keys($value));
                $empty = array_fill_keys($omitted, null);
                $patch[$field] = (object) [...$empty, ...$value];
                $removed = array_diff(
                    array_keys(array_filter($previous[$field], static fn (string $text): bool => '' !== $text)),
                    array_keys($value),
                );

                if ([] !== $removed) {
                    $cleared = [
                        ...$cleared,
                        ...([] === $value ? [$field] : array_map(static fn (string $locale): string => $field . '.' . $locale, $removed)),
                    ];
                }
            }

            if (null === $superseded && $asset->key !== $set->mediaKey($content['id'])) {
                $patch['key'] = $set->mediaKey($content['id']);
            }

            if (null !== $content['fileName'] && $asset->publicName !== $content['fileName']) {
                // A set that gives a file name owns it on every load; a set without one gets the name of the rule at
                // its first release and leaves it to the editors afterwards (#2596).
                $patch['publicName'] = $content['fileName'];
            }
            $item = $this->admin->importFixtureMetadata($asset->id, $patch);

            if ([] !== $cleared) {
                $this->report->add($set->name, 'Media ' . $content['id'] . ' optional keys cleared: ' . implode(', ', $cleared) . '.');
            }

            // The alt text of a set picture is the one its sidecar or its content gives; none is made up from a title or
            // a file name (#2598). A picture without one is loaded and stays unreleased, and the report says so.
            if (null === $asset->releasedProfile && !MediaReleaseRules::described($asset->kind, $item['title'] ?? [], $item['alt'] ?? [])) {
                $this->report->add($set->name, 'Media ' . $content['id'] . ' has no alt text and was not released.');
            } elseif (null === $asset->releasedProfile) {
                // No release makes a name up (#2596). A set has no screen that shows one, and its author wrote the
                // texts for the website: where the set gives no file name, the loader sends the name of the rule.
                $name = $item['publicName'] ?? $item['publicNameSuggestion'] ?? null;
                $this->release->change($asset->id, ['version' => (int) ($item['version'] ?? $asset->version), 'released' => true] + (\is_string($name) ? ['publicName' => $name] : []), 'fixture:' . $set->name);
            }

            if (null !== $superseded) {
                $this->admin->transferFixtureKey($superseded, $asset->id, $set->mediaKey($content['id']));
            }
            $ids[$content['id']] = $asset->id;
        }

        return $ids;
    }

    /** @param array<string, string> $active */
    public function prune(DemoSet $set, array $active): void
    {
        new DemoMediaReplacement($this->entities, $this->admin)->prune($set, array_values($active), $this->usages);
    }

    /** @throws \RuntimeException */
    /** @param list<string> $contentIds */
    private function assertNotUsedElsewhere(DemoSet $set, MediaAsset $asset, array $contentIds = []): void
    {
        $own = [] === $contentIds ? array_map(static fn (array $content): string => $set->uuid('content', $content['id']), $set->contents) : $contentIds;

        foreach ($this->usages as $provider) {
            foreach ($provider->usages($asset->id, false) as $usage) {
                // A replacement retains this stable key; settings do not reference the old UUID.
                if ('site_settings' === $usage['type']) {
                    continue;
                }

                if (!\in_array($usage['id'], $own, true)) {
                    throw new \RuntimeException('The image with the key ' . $asset->key . ' is used by content that does not belong to this set; nothing was changed.');
                }
            }
        }
    }

    /** One receipt per image the set created; the hash keeps it within the receipt column and unique per set. */
    private function receipt(DemoSet $set, string $assetId): string
    {
        return new DemoMediaReplacement($this->entities, $this->admin)->receipt($set, $assetId);
    }

    /**
     * The media library folder of a path such as `Leistungen/Hosting`, created level by level through the folder module
     * when it does not exist. A folder that exists already (also an operator's) is reused and never changed or removed:
     * the loader only places its own images in it, and an overwrite puts them back there.
     */
    private function folder(DemoSet $set, ?string $path): ?string
    {
        $parent = null;

        foreach (null === $path ? [] : explode('/', $path) as $name) {
            $candidate = new MediaFolder($set->uuid('folder', ($parent ?? 'root') . ':' . $name), null, $name, new \DateTimeImmutable('@0'));
            $existing = $this->entities->getRepository(MediaFolder::class)->findOneBy([
                'parentScope' => $parent ?? 'root',
                'nameLower'   => $candidate->nameLower,
            ]);
            $parent = $existing instanceof MediaFolder ? $existing->id : (string) ($this->folders->change(null, ['name' => $name, 'parentId' => $parent])['id'] ?? throw new \RuntimeException('A media folder of the demo set could not be created.'));
        }

        return $parent;
    }

    /** An asset of the set's key with the bytes of the set's file that never became ready or public: a failed earlier run. */
    private function repairable(MediaAsset $asset, string $hash): bool
    {
        return 'ready' !== $asset->status && null === $asset->releasedProfile && $asset->hash === $hash;
    }

    private function hash(DemoSet $set, string $id, string $file): string
    {
        $hash = isset($set->archives[$id]) ? hash('sha256', DemoArchives::bytes($set->archives[$id]['files'])) : hash_file('sha256', $file);

        return false === $hash ? throw new \RuntimeException('Could not hash demo media.') : $hash;
    }

    private function importArchive(DemoSet $set, string $id, ?string $folderId): string
    {
        $temporary = StoragePath::folder($this->temporary);
        new Filesystem()->mkdir($temporary, 0700);
        // Not tempnam(): it goes to the temporary folder of the system when this one cannot be written.
        $name = 'demo-archive-' . bin2hex(random_bytes(12));
        $file = StoragePath::file($temporary, $name);

        try {
            if (false === @file_put_contents($file, DemoArchives::bytes($set->archives[$id]['files']))) {
                throw new \RuntimeException('Could not write the demo archive.');
            }

            return $this->documents->import($file, 'gz', $id . '.tar.gz', $folderId);
        } finally {
            new Filesystem()->remove(StoragePath::entry($temporary, $name));
        }
    }

    private function asset(string $key): ?MediaAsset
    {
        $asset = $this->entities->getRepository(MediaAsset::class)->findOneBy(['key' => $key]);

        return $asset instanceof MediaAsset ? $asset : null;
    }
}
