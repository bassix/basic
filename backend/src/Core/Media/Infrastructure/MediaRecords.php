<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaStorageCheck;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\DocumentProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StoragePath;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/**
 * Self-describing media volume (#937). The database stays authoritative; the volume carries a projection of the durable
 * facts of every asset, so an operator or a later recovery can read the files without the database:
 *
 * - `private/<id>/original.<ext>` and `original-<hash>.<ext>`: retained originals (see OriginalFile);
 * - `private/<id>/record.json`: strict, versioned facts: hash, type, size, file name, folder ID, key, titles,
 *   alt texts, captions, trash state (schema 1 means active) and the name in the public address (#2596; schema 2 has
 *   none). Schema 4 adds the importing module for labelled images only. A release or revoke is never stored: whatever is recovered from records stays protected until staff release
 *   it again (R-95-44). The name is a text like the title and grants nothing;
 * - `private/tombstones/<id>.json`: the intent to erase an asset, written before the row is deleted and kept after it.
 *
 * Guarantee: a killed process or container never leaves a half-written record, and an erasure that did not finish is
 * completed by `app:media:storage-check --repair`. A record is written under the media write lock right after the
 * commit; if that write fails the request still succeeds, `media_record_failed` is logged and the check repairs it. The
 * claim is process and container interruption with an intact database, not host power loss.
 */
final class MediaRecords implements MediaStorageCheck
{
    public const string RETENTION = 'retention.json';
    public const string RECORD = 'record.json';
    public const string TOMBSTONES = 'tombstones';

    /** Where the files of an asset lie, each in a folder with its ID. */
    public const array AREAS = ['private', 'public', 'protected', 'private/work'];

    private const int WITH_ORIGIN = 4;
    private const int MAX_BYTES = 262144;
    private const array LEGACY_KEYS = ['schema', 'id', 'kind', 'hash', 'mime', 'originalBytes', 'original', 'filename', 'folderId', 'key', 'title', 'alt', 'caption', 'uploadedAt'];
    private const array TRASH_KEYS = [...self::LEGACY_KEYS, 'trashed'];
    private const array KEYS = [...self::TRASH_KEYS, 'publicName'];

    /** @var list<string> */
    private array $deferred = [];

    public function __construct(
        private readonly EntityManagerInterface $entities,
        #[Autowire('%app.media_dir%')]
        private readonly string $storage,
        private readonly LoggerInterface $logger,
        private readonly Clock $clock,
        private readonly MediaWriteLock $writeLock,
        private readonly Filesystem $files = new Filesystem(),
    ) {
    }

    /** Best effort after the commit: the database is already right, so a failure is logged and never fails the request. */
    public function write(MediaAsset $asset): void
    {
        try {
            $this->put($asset);
        } catch (\Throwable) {
            $this->logger->error('Media record write failed.', ['event' => 'media_record_failed', 'assetId' => $asset->id]);
        }
    }

    /**
     * For a writer whose commit belongs to its caller, such as a release from the publish dialog: the records follow
     * when the outermost media write has returned, still under the lock. A write that throws leaves them alone.
     */
    public function after(MediaWriteLock $lock, string ...$ids): void
    {
        $lock->afterwards(function () use ($ids): void {
            foreach ($ids as $id) {
                try {
                    $asset = $this->entities->find(MediaAsset::class, $id);

                    if ($asset instanceof MediaAsset) {
                        $this->put($asset);
                    }
                } catch (\Throwable) {
                    $this->logger->error('Media record write failed.', ['event' => 'media_record_failed', 'assetId' => $id]);
                }
            }
        });
    }

    /** Remember assets changed inside a transaction; {@see flush()} writes them once it is committed. */
    public function defer(string ...$ids): void
    {
        array_push($this->deferred, ...array_values($ids));
    }

    public function flush(): void
    {
        $ids = array_values(array_unique($this->deferred));
        $this->deferred = [];

        foreach ($ids as $id) {
            $asset = $this->entities->find(MediaAsset::class, $id);

            if ($asset instanceof MediaAsset) {
                $this->write($asset);
            }
        }
    }

    public function discard(): void
    {
        $this->deferred = [];
    }

    /** Fail closed: without a durable intent the row is not deleted. Nothing stays behind when one write fails. */
    public function tombstone(string ...$ids): void
    {
        $written = [];

        try {
            foreach ($ids as $id) {
                $this->writeTombstone($id);
                $written[] = $id;
            }
        } catch (\Throwable $error) {
            // The rows are live and nothing is deleted yet: a tombstone must never outlive an abandoned delete.
            foreach ($written as $id) {
                $this->removeTombstone($id);
            }

            throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
        }
    }

    /** After a failed delete: keep the intent unless the row is provably still there. */
    public function untombstoneIfLive(string ...$ids): void
    {
        foreach ($ids as $id) {
            try {
                if (0 < $this->entities->getConnection()->createQueryBuilder()->select('COUNT(id)')->from('media_asset')->where('id = :id')->setParameter('id', $id)->fetchOne()) {
                    $this->removeTombstone($id);
                }
            } catch (\Throwable) {
                // Unknown state: the tombstone stays, the check settles it against the database.
            }
        }
    }

    public function prune(int $days): array
    {
        return $this->writeLock->run(fn (): array => $this->pruneLocked($days));
    }

    /**
     * Compare the volume with the database. Findings: `original_missing`, `original_changed`, `original_legacy`,
     * `record_missing`, `record_invalid`, `record_stale`, `tombstone_live`, `erasure_pending`, `temporary_file`
     * (repairable), `erasure_refused` (a tombstone, but the table is empty while directories exist), `orphan` (a directory without row and tombstone) and `foreign_entry` (a link, a special file or a name with control characters; the ID is its path). The last three are only ever reported. Repair rewrites records,
     * renames a legacy original, removes a stale tombstone and finishes an erasure that has a tombstone and no row. It
     * never deletes a row and never a directory without a tombstone, so a wrong or empty database cannot cost files.
     *
     * @return list<array{code: string, id: string, repaired: bool}>
     */
    public function check(bool $repair, bool $hashes = false): array
    {
        $findings = [];
        $known = [];
        $after = '';

        do {
            /** @var list<MediaAsset> $assets */
            $assets = $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')->where('a.id > :after')->setParameter('after', $after)->orderBy('a.id', 'ASC')->setMaxResults(100)->getQuery()->getResult();

            foreach ($assets as $asset) {
                $after = $asset->id;
                $known[$asset->id] = true;
                array_push($findings, ...$this->checkAsset($asset, $repair, $hashes));
            }
            $this->entities->clear();
        } while (100 === count($assets));

        $tombstones = $this->tombstoned();
        $directories = $this->directories();
        // A tombstone can outlive an abandoned delete (killed process, unreachable database). Against an empty table with
        // asset directories on the volume the database is more likely lost or wrong than every asset deleted: report only.
        $suspect = [] === $known && [] !== $directories;
        $tombstoned = array_flip($tombstones);

        foreach ($tombstones as $id) {
            if (isset($known[$id])) {
                if ($repair) {
                    $this->removeTombstone($id);
                }
                $findings[] = ['code' => 'tombstone_live', 'id' => $id, 'repaired' => $repair];
            } elseif ($this->leftovers($id)) {
                $findings[] = $suspect ? ['code' => 'erasure_refused', 'id' => $id, 'repaired' => false] : ['code' => 'erasure_pending', 'id' => $id, 'repaired' => $repair && self::removeFiles($this->files, $this->storage, $id)];
            }
        }

        foreach ($directories as $id) {
            if (!isset($known[$id]) && !isset($tombstoned[$id])) {
                $findings[] = ['code' => 'orphan', 'id' => $id, 'repaired' => false];
            }
        }

        // After the repairs, which remove some of them. The workers change their folder all the time, and nobody else reads it.
        foreach (['private', 'public', 'protected', 'contact-attachments'] as $area) {
            foreach (StoragePath::foreignEntries(StoragePath::folder($this->storage, $area), 'private' === $area ? 'work' : '') as $entry) {
                $findings[] = ['code' => 'foreign_entry', 'id' => $area . '/' . $entry, 'repaired' => false];
            }
        }

        return $findings;
    }

    /** A record is trusted only as a regular file of bounded size with the expected schema and its own directory's ID. */
    public static function valid(string $path, string $id): bool
    {
        $size = is_link($path) || !is_file($path) ? false : filesize($path);

        if (false === $size || $size > self::MAX_BYTES) {
            return false;
        }

        try {
            $record = json_decode((string) @file_get_contents($path), true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return false;
        }

        if (!is_array($record)) {
            return false;
        }
        $keys = self::WITH_ORIGIN === ($record['schema'] ?? null) ? [...self::KEYS, 'origin'] : self::KEYS;
        $compatible = match ($record['schema'] ?? null) {
            1                    => self::LEGACY_KEYS === array_keys($record),
            2                    => self::TRASH_KEYS === array_keys($record) && is_bool($record['trashed']),
            3, self::WITH_ORIGIN => $keys === array_keys($record)
                && is_bool($record['trashed'])
                && (null === $record['publicName'] || (is_string($record['publicName']) && MediaAddress::validName($record['publicName'])))
                && (3 === $record['schema'] || ('image' === $record['kind'] && is_string($record['origin']) && 1 === preg_match('/^[a-z][a-z0-9_]{0,31}$/D', $record['origin']))),
            default => false,
        };

        return $compatible && $id === ($record['id'] ?? null) && in_array($record['original'] ?? null, OriginalFile::names(is_string($record['hash'] ?? null) && 1 === preg_match('/^[a-f0-9]{64}$/D', $record['hash']) ? $record['hash'] : null), true);
    }

    /** All files of an asset, each area for itself: what cannot be removed in one keeps nothing alive in the others. */
    public static function removeFiles(Filesystem $files, string $storage, string $id): bool
    {
        $removed = true;

        foreach (self::AREAS as $area) {
            try {
                StoragePath::removeFolder($files, $storage, $area, $id);
            } catch (\Throwable) {
                $removed = false;
            }
        }

        return $removed;
    }

    /** @return array{count: int, bytes: int} */
    private function pruneLocked(int $days): array
    {
        $cutoff = $this->clock->now()->getTimestamp() - $days * 86400;
        $count = $bytes = 0;
        $after = '';

        do {
            // Read the latest generation under the lock even if Doctrine already knows the asset.
            /** @var list<MediaAsset> $assets */
            $assets = $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')
                ->where('a.id > :after')->andWhere('a.kind = :kind')->andWhere('a.status = :status')
                ->setParameter('after', $after)->setParameter('kind', 'image')->setParameter('status', 'ready')
                ->orderBy('a.id', 'ASC')->setMaxResults(100)->getQuery()
                ->setHint(\Doctrine\ORM\Query::HINT_REFRESH, true)->getResult();

            foreach ($assets as $asset) {
                $after = $asset->id;
                $candidates = $this->superseded($asset);

                // Keep every recovery option if the current bytes or the recovery record are missing or stale.
                if ([] === $candidates || [] !== $this->checkAsset($asset, false, true)) {
                    continue;
                }

                $dates = $this->retention($asset, $candidates);

                foreach ($dates as $name => $replaced) {
                    $path = StoragePath::real($this->storage, 'private', $asset->id, $name);

                    if (null === $path || !is_file($path)) {
                        continue;
                    }
                    $size = filesize($path);

                    if (false === $size || $replaced >= $cutoff) {
                        continue;
                    }
                    StoragePath::removeFile($this->files, $this->storage, 'private', $asset->id, $name);
                    unset($dates[$name]);
                    ++$count;
                    $bytes += $size;
                }

                if (count($dates) !== count($candidates)) {
                    DurableFile::write(StoragePath::file($this->storage, 'private', $asset->id, self::RETENTION), json_encode($dates, JSON_THROW_ON_ERROR));
                }
            }
            $this->entities->clear();
        } while (100 === count($assets));

        return ['count' => $count, 'bytes' => $bytes];
    }

    /** @return list<string> */
    private function superseded(MediaAsset $asset): array
    {
        $active = OriginalFile::find($this->storage, $asset->id, $asset->hash);
        // A failed job still owns its source because a manual retry queues it again.
        $replacement = $asset->regeneration['replacement']['hash'] ?? null;
        $names = [];

        foreach ($this->entries('private', $asset->id) as $name) {
            if ($name === $active) {
                continue;
            }

            if (OriginalFile::LEGACY === $name) {
                $names[] = $name;

                continue;
            }

            if (1 !== preg_match('/^original(?:-([a-f0-9]{64}))?\.(?:jpg|png|webp)$/D', $name, $match)) {
                continue;
            }

            if (isset($match[1]) && ($match[1] === $asset->hash || $match[1] === $replacement)) {
                continue;
            }
            $names[] = $name;
        }

        return $names;
    }

    private function tombstonePath(string $id): string
    {
        return StoragePath::entry($this->storage, 'private', self::TOMBSTONES, $id . '.json');
    }

    private function writeTombstone(string $id): void
    {
        $directory = StoragePath::folder($this->storage, 'private', self::TOMBSTONES);

        if (!Uuid::isValid($id) || (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory))) {
            throw new \RuntimeException('Media tombstone unavailable.');
        }
        DurableFile::write($this->tombstonePath($id), json_encode(['schema' => 1, 'id' => $id, 'deletedAt' => $this->clock->now()->format(DATE_ATOM)], JSON_THROW_ON_ERROR|JSON_PRETTY_PRINT) . "\n");
    }

    /** @return list<array{code: string, id: string, repaired: bool}> */
    private function checkAsset(MediaAsset $asset, bool $repair, bool $hashes): array
    {
        $findings = [];
        $add = static function (string $code, bool $repaired) use (&$findings, $asset): void {
            $findings[] = ['code' => $code, 'id' => $asset->id, 'repaired' => $repaired];
        };
        $release = 'document' === $asset->kind && null !== $asset->releasedProfile ? ($asset->releasedVariants[0] ?? null) : null;
        $releasedHash = $release['checksum'] ?? '';
        $checkOriginal = function (string $hash) use ($asset, $hashes, $add): ?string {
            $name = $this->original($asset, $hash);

            if (null === $name) {
                $add('original_missing', false);

                return null;
            }

            if ($hashes && @hash_file('sha256', StoragePath::file($this->storage, 'private', $asset->id, $name)) !== $hash) {
                $add('original_changed', false);
            }

            return $name;
        };

        if ('document' === $asset->kind && null !== $asset->releasedProfile) {
            if (!DocumentProfile::valid($asset->releasedProfile, $releasedHash) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $releasedHash)) {
                $add('original_changed', false);
            } elseif ($releasedHash !== $asset->hash) {
                $checkOriginal($releasedHash);
            }
        }
        $name = $checkOriginal($asset->hash);

        if (null === $name) {
            return $findings;
        }
        $directory = StoragePath::folder($this->storage, 'private', $asset->id);

        if (OriginalFile::LEGACY === $name) {
            $renamed = false;

            try {
                $mime = new \finfo(FILEINFO_MIME_TYPE)->file($directory . '/' . $name);
                $target = false === $mime ? null : OriginalFile::name($mime);
                $renamed = $repair && null !== $target && !file_exists($directory . '/' . $target) && rename($directory . '/' . $name, $directory . '/' . $target);
            } catch (\DomainException) {
            }
            $add('original_legacy', $renamed);
            $name = $renamed && isset($target) ? $target : $name;
        }
        $path = $directory . '/' . self::RECORD;
        $expected = $this->encode($asset, $name);

        $temporary = $path . DurableFile::TEMPORARY;

        if (file_exists($temporary) || is_link($temporary)) {
            $add('temporary_file', $repair && @unlink($temporary));
        }
        $state = 'record_missing';

        if (is_link($path) || (file_exists($path) && !is_file($path))) {
            $state = 'record_invalid';
        } elseif (is_file($path)) {
            $state = self::valid($path, $asset->id) ? ($expected === file_get_contents($path) ? null : 'record_stale') : 'record_invalid';
        }

        if (null !== $state) {
            $fixed = false;

            if ($repair) {
                try {
                    // Not the content: a link is removed without its target. A folder stays, and with it the finding.
                    if (is_link($path) || !is_file($path)) {
                        @unlink($path);
                    }
                    DurableFile::write($path, $expected);
                    $fixed = true;
                } catch (\Throwable) {
                }
            }
            $add($state, $fixed);
        }

        return $findings;
    }

    private function original(MediaAsset $asset, string $hash): ?string
    {
        $name = OriginalFile::find($this->storage, $asset->id, $hash);

        if (null === $name || 'document' !== $asset->kind || str_starts_with($name, 'original-' . $hash . '.')) {
            return $name;
        }

        // Before release or after withdrawal, only the bytes distinguish the initial upload from a stale fallback.
        if (null === $asset->releasedProfile) {
            return @hash_file('sha256', StoragePath::file($this->storage, 'private', $asset->id, $name)) === $hash ? $name : null;
        }

        // Only the initial release can use the unversioned upload. A distinct draft is always a replacement.
        $release = $asset->releasedVariants[0] ?? null;

        return $hash === ($release['checksum'] ?? null) && 'versioned' !== ($release['name'] ?? null) ? $name : null;
    }

    /**
     * Only the storage scan decides which names are eligible. A missing date starts a full
     * retention period, including after recovery. Reusing an original clears its old date.
     *
     * @param list<string> $candidates
     *
     * @return array<string, int>
     */
    private function retention(MediaAsset $asset, array $candidates): array
    {
        $path = StoragePath::file($this->storage, 'private', $asset->id, self::RETENTION);
        $previous = [];

        if (is_file($path)) {
            $data = file_get_contents($path, false, null, 0, self::MAX_BYTES + 1);
            $decoded = false !== $data && strlen($data) <= self::MAX_BYTES ? json_decode($data, true, 3) : null;

            if (is_array($decoded)) {
                $previous = $decoded;
            }
        }
        $dates = [];
        $now = $this->clock->now()->getTimestamp();

        foreach ($candidates as $name) {
            $date = $previous[$name] ?? null;
            // A replacement rewrites the original before activation. A newer write invalidates
            // an old date if the activation could not clear it. File age never proves expiry.
            $original = StoragePath::real($this->storage, 'private', $asset->id, $name);
            $written = null === $original ? false : @filemtime($original);
            $dates[$name] = is_int($date) && $date > 0 && false !== $written && $date >= $written ? $date : $now;
        }

        if ($dates !== $previous) {
            DurableFile::write($path, json_encode($dates, JSON_THROW_ON_ERROR));
        }

        return $dates;
    }

    private function put(MediaAsset $asset): void
    {
        $name = $this->original($asset, $asset->hash) ?? throw new \RuntimeException('Media original unavailable.');

        if ('image' === $asset->kind) {
            $this->retention($asset, $this->superseded($asset));
        }
        DurableFile::write(StoragePath::file($this->storage, 'private', $asset->id, self::RECORD), $this->encode($asset, $name));
    }

    private function encode(MediaAsset $asset, string $original): string
    {
        return json_encode([
            'schema'        => null === $asset->origin ? 3 : self::WITH_ORIGIN,
            'id'            => $asset->id,
            'kind'          => $asset->kind,
            'hash'          => $asset->hash,
            'mime'          => $asset->mime,
            'originalBytes' => $asset->originalBytes,
            'original'      => $original,
            'filename'      => $asset->filename,
            'folderId'      => $asset->folder?->id,
            'key'           => $asset->key,
            'title'         => (object) $asset->title,
            'alt'           => (object) $asset->alt,
            'caption'       => (object) $asset->caption,
            'uploadedAt'    => $asset->uploadedAt?->format(DATE_ATOM),
            'trashed'       => $asset->trashed,
            'publicName'    => $asset->publicName,
            ...(null === $asset->origin ? [] : ['origin' => $asset->origin]),
        ], JSON_THROW_ON_ERROR|JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE) . "\n";
    }

    /** @return list<string> */
    private function tombstoned(): array
    {
        $ids = [];

        foreach ($this->entries('private', self::TOMBSTONES) as $entry) {
            if (1 === preg_match('/^([a-f0-9-]{36})\.json$/D', $entry, $match) && Uuid::isValid($match[1])) {
                $ids[] = $match[1];
            }
        }

        return $ids;
    }

    /** @return list<string> */
    private function entries(string ...$parts): array
    {
        $directory = StoragePath::folder($this->storage, ...$parts);

        if (!is_dir($directory)) {
            return [];
        }

        $entries = @scandir($directory);

        // Unreadable is not empty: the check would report a clean storage.
        return false === $entries ? throw new \RuntimeException('A folder of the media storage cannot be read.') : $entries;
    }

    /** @return list<string> */
    private function directories(): array
    {
        $ids = [];

        foreach ($this->entries('private') as $entry) {
            if (1 === preg_match('/^[a-f0-9-]{36}$/D', $entry) && Uuid::isValid($entry) && is_dir(StoragePath::entry($this->storage, 'private', $entry))) {
                $ids[] = $entry;
            }
        }

        return $ids;
    }

    private function leftovers(string $id): bool
    {
        return array_any($this->areas($id), fn (string $path): bool => file_exists($path) || is_link($path));
    }

    /** @return list<string> */
    private function areas(string $id): array
    {
        return array_map(fn (string $area): string => StoragePath::entry($this->storage, $area, $id), self::AREAS);
    }

    private function removeTombstone(string $id): void
    {
        try {
            StoragePath::removeFile($this->files, $this->storage, 'private', self::TOMBSTONES, $id . '.json');
        } catch (\Throwable) {
            $this->logger->error('Media tombstone clean-up required.', ['event' => 'media_tombstone_failed', 'assetId' => $id]);
        }
    }
}
