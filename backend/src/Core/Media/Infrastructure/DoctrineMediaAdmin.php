<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\LocalizedValues;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\TreeNode;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Core\Shared\Infrastructure\SystemClock;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaAdmin implements MediaAdmin
{
    /** Bounded read retries while a folder move commits; then a retryable answer, never a mixed page. */
    private const int READ_ATTEMPTS = 3;

    /** @param iterable<MediaUsageProvider> $providers */
    public function __construct(private EntityManagerInterface $entities, private MediaWriteLock $lock, #[AutowireIterator('app.media_usage')] private iterable $providers, #[Autowire('%app.media_dir%')] private string $storage, private LoggerInterface $logger, private MediaRecords $records, private ReleaseName $names, private Filesystem $files = new Filesystem(), private Clock $clock = new SystemClock(), private LocalizedValues $localized = new LocalizedValues(), private YamlMediaKeys $keys = new YamlMediaKeys([]))
    {
    }
    public function read(?string $id, string $query, int $page, int $limit, bool $usages, string $sort = 'date', string $order = 'desc', string $folder = 'root', string $scope = 'folder', ?bool $released = null, bool $trashed = false, ?string $kind = null, ?string $containing = null): array
    {
        if (null !== $id) {
            try {
                if ($usages) {
                    // A reference cannot change between the visible list and the full confirmation revision.
                    return $this->lock->run(fn (): array => $this->usagePreview($this->asset($id)->id), files: false);
                }

                return $this->item($this->asset($id), $this->locale());
            } catch (\Throwable $error) {
                throw Contention::in($error) ? new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error) : $error;
            }
        }

        if ($page < 1 || $page > 999999 || $limit > 100 || !in_array($limit, [20, 24, 48, 96], true) || mb_strlen($query) > 200) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $field = match ($sort) {
            'date'  => 'a.uploadedAt',
            'name'  => 'a.nameSort',
            'size'  => 'a.originalBytes',
            default => throw new Rejected(Rejection::InvalidRequest),
        };

        if (!in_array($order, ['asc', 'desc'], true)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (!in_array($scope, ['folder', 'subtree', 'all'], true)) {
            throw new Rejected(Rejection::Validation);
        }

        // Folder bounds, count, page and paths are separate statements: a structural move between them would mix two
        // tree states in one answer. The page is accepted only if the tree revision did not change while it was built.
        $folders = new FolderLookup($this->entities);

        for ($attempt = 0; $attempt < self::READ_ATTEMPTS; ++$attempt) {
            $revision = $folders->revision();
            $result = $this->page($folders, $field, $query, $page, $limit, $order, $folder, $scope, $released, $trashed, $kind, $containing);

            if ($revision === $folders->revision()) {
                return $result;
            }
            $this->entities->clear();
        }

        throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1);
    }

    public function summary(int $recent = 5): array
    {
        /** @var array{count: string|int, bytes: string|int|null, notReleased: string|int|null, trashed: string|int|null} $totals */
        $totals = $this->entities->createQueryBuilder()
            ->select('SUM(CASE WHEN a.trashed = true THEN 1 ELSE 0 END) AS trashed', 'COUNT(a.id) AS count', 'SUM(a.originalBytes) AS bytes', 'SUM(CASE WHEN a.trashed = false AND a.releasedProfile IS NULL THEN 1 ELSE 0 END) AS notReleased')
            ->from(MediaAsset::class, 'a')->getQuery()->getSingleResult();

        /** @var list<MediaAsset> $latest */
        $latest = 0 === $recent ? [] : $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')
            ->where('a.trashed = false')->addSelect('CASE WHEN a.uploadedAt IS NULL THEN 1 ELSE 0 END AS HIDDEN missing')
            ->orderBy('missing', 'ASC')->addOrderBy('a.uploadedAt', 'DESC')->addOrderBy('a.id', 'DESC')
            ->setMaxResults($recent)->getQuery()->getResult();

        return [
            'count'       => (int) $totals['count'],
            'trashed'     => (int) $totals['trashed'],
            'bytes'       => (int) $totals['bytes'],
            'notReleased' => (int) $totals['notReleased'],
            'recent'      => array_map(static fn (MediaAsset $asset): array => ['id' => $asset->id, 'filename' => $asset->filename, 'uploadedAt' => $asset->uploadedAt?->format(\DATE_ATOM)], $latest),
        ];
    }
    public function change(string $id, ?array $patch, ?int $version = null, bool $confirm = false, ?string $usageRevision = null, ?string $action = null, string $actor = 'system'): ?array
    {
        return $this->write($id, $patch, $version, $confirm, $usageRevision, $action, $actor, fixture: false);
    }

    public function importFixtureMetadata(string $id, array $patch): ?array
    {
        return $this->write($id, $patch, null, false, null, null, 'system', fixture: true);
    }

    public function transferFixtureKey(string $oldId, string $newId, string $key): void
    {
        $this->lock->run(function () use ($oldId, $newId, $key): void {
            $this->entities->clear();
            $old = $this->asset($oldId);
            $new = $this->asset($newId);

            if ($old->trashed || $new->trashed || $old->key !== $key || null !== $new->key || 'ready' !== $new->status) {
                throw new Rejected(Rejection::StateConflict);
            }

            // Free the unique key before assigning it, without committing a missing key.
            $this->entities->wrapInTransaction(function () use ($old, $new, $key): void {
                $old->key = null;
                $old->incrementVersion();
                $this->entities->flush();
                $new->key = $key;
                $new->incrementVersion();
            });
            $this->records->write($old);
            $this->records->write($new);
        });
    }

    public function bulk(array $body): array
    {
        $action = $body['action'] ?? null;
        $ids = $body['ids'] ?? null;
        $versions = $body['versions'] ?? null;
        $allowed = match ($action) {
            'move'   => ['action', 'ids', 'versions', 'folderId'],
            'delete' => ['action', 'ids', 'versions', 'confirm', 'usageRevision'],
            default  => throw new Rejected(Rejection::Validation),
        };

        if ([] !== array_diff(array_keys($body), $allowed) || !is_array($ids) || !array_is_list($ids) || count($ids) < 1 || count($ids) > 100 || !$versions instanceof \stdClass || (array_key_exists('confirm', $body) && !is_bool($body['confirm'])) || (array_key_exists('usageRevision', $body) && (!is_string($body['usageRevision']) || 1 !== preg_match('/^[a-f0-9]{64}$/D', $body['usageRevision'])))) {
            throw new Rejected(Rejection::Validation);
        }

        foreach ($ids as $id) {
            if (!is_string($id) || !Uuid::isValid($id)) {
                throw new Rejected(Rejection::Validation);
            }
        }
        $ids = array_map(strtolower(...), $ids);
        $expected = [];

        foreach (get_object_vars($versions) as $id => $version) {
            if (!is_string($id) || !Uuid::isValid($id) || !is_int($version) || $version < 1 || isset($expected[strtolower($id)])) {
                throw new Rejected(Rejection::Validation);
            }
            $expected[strtolower($id)] = $version;
        }

        if (count(array_unique($ids)) !== count($ids) || count($expected) !== count($ids) || [] !== array_diff($ids, array_keys($expected)) || ('move' === $action && !array_key_exists('folderId', $body))) {
            throw new Rejected(Rejection::Validation);
        }
        sort($ids);

        try {
            return $this->lock->run(function () use ($action, $ids, $expected, $body): array {
                $folder = 'move' === $action ? new FolderLookup($this->entities)->get($body['folderId']) : null;

                /** @var list<MediaAsset> $assets */
                $assets = $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')
                    ->where('a.id IN (:ids)')->setParameter('ids', $ids)->orderBy('a.id', 'ASC')->getQuery()->setHint(Query::HINT_REFRESH, true)->getResult();

                if (count($assets) !== count($ids)) {
                    throw new NotFoundHttpException();
                }
                $previous = [];
                $previews = [];

                foreach ($assets as $asset) {
                    if ($asset->version !== $expected[$asset->id]) {
                        throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $asset->version]);
                    }

                    if ('move' === $action && $asset->trashed) {
                        throw new Rejected(Rejection::StateConflict);
                    }
                    $previous[] = ['id' => $asset->id, 'folderId' => $asset->folder?->id];

                    if ('delete' === $action) {
                        if (!$asset->trashed) {
                            throw new Rejected(Rejection::StateConflict);
                        }
                        $previews[] = ['id' => $asset->id] + $this->usagePreview($asset->id);
                    }
                }

                if ('delete' === $action) {
                    $revision = hash('sha256', json_encode($previews, JSON_THROW_ON_ERROR));

                    if (true !== ($body['confirm'] ?? false) || ($body['usageRevision'] ?? null) !== $revision) {
                        throw new Rejected(Rejection::InUse, members: ['assets' => $previews, 'usageRevision' => $revision]);
                    }

                    foreach ($assets as $index => $asset) {
                        $this->checkDeletion($asset, true, $previews[$index]['revision']);
                    }
                }
                // Every ID, expected version, destination and confirmation has passed before the first mutation.
                $moved = [];

                if ('delete' === $action) {
                    // The durable intent comes first: a crash after the commit still finishes the erasure (storage-check).
                    $this->records->tombstone(...array_map(static fn (MediaAsset $asset): string => $asset->id, $assets));
                }

                try {
                    $this->entities->wrapInTransaction(function () use ($assets, $action, $folder, &$moved): void {
                        foreach ($assets as $asset) {
                            if ('delete' === $action) {
                                $this->entities->remove($asset);
                            } elseif ($asset->folder?->id !== $folder?->id) {
                                $asset->folder = $folder;
                                $asset->incrementVersion();
                                $moved[] = $asset;
                            }
                        }
                    });
                } catch (\Throwable $error) {
                    if ('delete' === $action) {
                        $this->records->untombstoneIfLive(...array_map(static fn (MediaAsset $asset): string => $asset->id, $assets));
                    }

                    throw $error;
                }

                foreach ($moved as $asset) {
                    $this->records->write($asset);
                }

                if ('delete' === $action) {
                    foreach ($assets as $asset) {
                        $this->cleanup($asset);
                    }

                    return ['items' => []];
                }

                $locale = $this->locale();

                return ['items' => array_map(fn (MediaAsset $a): array => $this->item($a, $locale), $assets), 'previousFolders' => $previous];
            });
        } catch (\Throwable $error) {
            // The failed transaction is rolled back before the operator can retry the unchanged selection.
            throw Contention::in($error) ? new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error) : $error;
        }
    }

    /**
     * @param array<string, mixed>|null $patch
     *
     * @return array<string, mixed>|null
     */
    private function write(string $id, ?array $patch, ?int $version, bool $confirm, ?string $usageRevision, ?string $action, string $actor, bool $fixture): ?array
    {
        try {
            return $this->apply($id, $patch, $version, $confirm, $usageRevision, $action, $actor, $fixture);
        } catch (\Throwable $error) {
            // The failed transaction is rolled back and nothing changed; the same request may be sent again.
            throw Contention::in($error) ? new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error) : $error;
        }
    }

    /** @return array<string, mixed> */
    private function page(FolderLookup $folders, string $field, string $query, int $page, int $limit, string $order, string $folder, string $scope, ?bool $released, bool $trashed, ?string $kind, ?string $containing): array
    {
        $qb = $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')->where('a.trashed = :trashed')->setParameter('trashed', $trashed);

        if ($trashed) {
            $scope = 'all';
            $folder = 'root';
        }

        if ('' !== $query) {
            $literal = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], MediaSearchText::normalize($query));
            // The public name is matched in its own column (#2596): a release writes it without the search listener.
            $qb->andWhere("(a.searchText LIKE :query ESCAPE '!' OR a.publicName LIKE :query ESCAPE '!')")->setParameter('query', '%' . $literal . '%');
        }

        if (null !== $released) {
            // The release filter is the dashboard's "not released" view: it combines with every folder scope.
            $qb->andWhere($released ? 'a.releasedProfile IS NOT NULL' : 'a.releasedProfile IS NULL');
        }

        if (null !== $kind) {
            // A picker lists only what can be chosen in it (#2743); page, total and pages count the same files.
            $qb->andWhere('a.kind = :kind')->setParameter('kind', $kind);
        }
        $destination = $folders->get('root' === $folder ? null : $folder);

        if ('folder' === $scope) {
            if (!$destination instanceof MediaFolder) {
                $qb->andWhere('a.folder IS NULL');
            } else {
                $qb->andWhere('a.folder = :folder')->setParameter('folder', $destination->id);
            }
        }

        if ('subtree' === $scope && $destination instanceof MediaFolder) {
            $node = $folders->position($destination);
            $qb->innerJoin(TreeNode::class, 'n', 'WITH', 'n.id = IDENTITY(a.folder) AND n.tree = :tree')
                ->andWhere('n.lft >= :left AND n.rgt <= :right')->setParameter('tree', MediaFolder::TREE)->setParameter('left', $node['lft'])->setParameter('right', $node['rgt']);
        }
        $counter = clone $qb;
        $total = (int) $counter->select('COUNT(a.id)')->getQuery()->getSingleScalarResult();

        if (null !== $containing) {
            // The files before this one in the order below. If the filters leave it out, its page does not hold it.
            $own = 'o' . substr($field, 1);
            $before = 'asc' === $order ? '<' : '>';
            $counter = (clone $qb)->select('COUNT(a.id)')
                ->innerJoin(MediaAsset::class, 'o', 'WITH', 'o.id = :containing')->setParameter('containing', $containing)
                ->andWhere("($field IS NOT NULL AND $own IS NULL) OR $field $before $own OR (($field = $own OR ($field IS NULL AND $own IS NULL)) AND a.id $before o.id)");
            $page = intdiv((int) $counter->getQuery()->getSingleScalarResult(), $limit) + 1;
        }
        // Explicit null placement is identical on all engines; legacy dates and sizes stay unknown.
        $qb->addSelect('CASE WHEN ' . $field . ' IS NULL THEN 1 ELSE 0 END AS HIDDEN missing')
            ->orderBy('missing', 'ASC')->addOrderBy($field, $order)->addOrderBy('a.id', $order)
            ->setFirstResult(($page - 1) * $limit)->setMaxResults($limit);

        /** @var list<MediaAsset> $assets */
        $assets = $qb->getQuery()->getResult();

        $paths = $folders->paths(array_values(array_unique(array_filter(array_map(static fn (MediaAsset $asset): ?string => $asset->folder?->id, $assets), static fn (?string $id): bool => null !== $id))));

        $locale = $this->locale();

        return ['items' => array_map(fn (MediaAsset $asset): array => $this->item($asset, $locale) + ['folderPath' => $asset->folder instanceof MediaFolder ? $paths[$asset->folder->id] : []], $assets), 'total' => $total, 'page' => $page, 'pages' => max(1, (int) ceil($total / $limit))];
    }

    /**
     * @param array<string, mixed>|null $patch
     *
     * @return array<string, mixed>|null
     */
    private function apply(string $id, ?array $patch, ?int $version, bool $confirm, ?string $usageRevision, ?string $action, string $actor, bool $fixture): ?array
    {
        return $this->lock->run(function () use ($id, $patch, $version, $confirm, $usageRevision, $action, $actor, $fixture): ?array {
            $asset = $this->asset($id);
            $this->entities->refresh($asset);

            if (null !== $action) {
                if (!in_array($action, ['trash', 'restore'], true) || null === $version || $version < 1) {
                    throw new Rejected(Rejection::Validation);
                }

                if ($asset->trashed === ('trash' === $action)) {
                    return $this->item($asset, $this->locale());
                }

                if ($version !== $asset->version) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                if ('trash' === $action) {
                    $this->checkDeletion($asset, $confirm, $usageRevision);
                }
                $this->entities->wrapInTransaction(function () use ($asset, $action, $actor): void {
                    if ('trash' === $action) {
                        $asset->trash(MediaReleaseEvidence::forAsset($asset, null, $actor, $this->clock) + ['reason' => 'trash']);
                    } else {
                        $asset->restore();
                    }
                });
                $this->records->write($asset);

                return $this->item($asset, $this->locale());
            }

            if (null === $patch) {
                if (null === $version || $version < 1) {
                    throw new Rejected(Rejection::Validation);
                }

                if ($version !== $asset->version) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                if (!$asset->trashed) {
                    throw new Rejected(Rejection::StateConflict);
                }
                $this->checkDeletion($asset, $confirm, $usageRevision);
                $this->records->tombstone($asset->id);

                try {
                    $this->entities->remove($asset);
                    $this->entities->flush();
                } catch (\Throwable $error) {
                    $this->records->untombstoneIfLive($asset->id);

                    throw $error;
                }
                $this->cleanup($asset);

                return null;
            }

            if (!isset($patch['version']) || !\is_int($patch['version']) || $patch['version'] < 1 || [] !== array_diff(array_keys($patch), ['version', 'alt', 'title', 'caption', 'key', 'folderId', 'publicName'])) {
                throw new Rejected(Rejection::Validation);
            }

            if ($asset->trashed) {
                throw new Rejected(Rejection::StateConflict);
            }

            if ($patch['version'] !== $asset->version) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $alt = $this->merge($asset->alt, $patch, 'alt', $fixture);
            $title = $this->merge($asset->title, $patch, 'title', $fixture);
            $caption = $this->merge($asset->caption, $patch, 'caption', $fixture);
            $key = array_key_exists('key', $patch) ? $patch['key'] : $asset->key;

            if (null !== $key && (!\is_string($key) || 1 !== preg_match('/^[a-z0-9][a-z0-9_-]{0,99}$/D', $key))) {
                throw new Rejected(Rejection::Validation);
            }

            if (null !== $key && null !== ($other = $this->entities->getRepository(MediaAsset::class)->findOneBy(['key' => $key])) && $other->id !== $id) {
                throw new Rejected(Rejection::Validation);
            }

            if (null !== $asset->key && $key !== $asset->key) {
                $required = $this->keys->requires($asset->key);

                if ($required || [] !== $this->usages($id, false)) {
                    $preview = $this->usagePreview($id);

                    if ($required) {
                        $preview['items'][] = ['type' => 'manifest', 'id' => $asset->key, 'label' => $asset->key, 'href' => null];
                    }

                    throw new Rejected(Rejection::InUse, members: $preview);
                }
            }

            $folder = array_key_exists('folderId', $patch) ? new FolderLookup($this->entities)->get($patch['folderId']) : $asset->folder;
            $locale = $this->locale();
            $name = array_key_exists('publicName', $patch) ? $this->publicName($patch['publicName']) : $asset->publicName;

            if ([$alt, $title, $caption, $key, $folder?->id, $name] !== [$asset->alt, $asset->title, $asset->caption, $asset->key, $asset->folder?->id, $asset->publicName]) {
                $asset->folder = $folder;
                [$asset->alt, $asset->title, $asset->caption, $asset->key] = [$alt, $title, $caption, $key];

                if (null !== $name && $name !== $asset->publicName) {
                    $asset->name($name);
                } elseif (null === $name && null !== $asset->publicName) {
                    $asset->unname();
                }
                $asset->incrementVersion();
                $this->entities->flush();
                $this->records->write($asset);
            }

            return $this->item($asset, $locale);
        });
    }

    /**
     * The name an editor gives the public address (#2596). Only the form is checked: the name is never looked up and
     * never unique, because the address is found by ID and profile. Nothing is derived here: the stored name is the
     * one the request holds, so a form saves exactly what it showed. `null` takes the name away. A medium that is not
     * released can be named again with its next release; a released one is public under the plain address again.
     */
    private function publicName(mixed $name): ?string
    {
        if (null === $name) {
            return null;
        }

        // R-95-05a: what the website masks in a text is not published in an address either.
        if (null !== $code = MediaPublicName::refusal($name)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'publicName', 'code' => $code]]);
        }

        return \is_string($name) ? $name : null;
    }

    /**
     * The admin item with the name the rule proposes now, so that the rule is written once and the editor sees the
     * name before it is public. A release stores it only when its request sends it back.
     *
     * @return array<string, mixed>
     */
    private function item(MediaAsset $asset, ?string $locale): array
    {
        return $asset->toItem() + ['publicNameSuggestion' => $this->names->preview($asset->kind, $asset->title, $asset->alt, $asset->key, $asset->filename, $locale)];
    }

    private function locale(): ?string
    {
        return $this->names->locale();
    }

    private function checkDeletion(MediaAsset $asset, bool $confirm, ?string $revision): void
    {
        $preview = $this->usagePreview($asset->id);

        if (([] !== $this->usages($asset->id, false) && !$confirm) || ($confirm && $revision !== $preview['revision'])) {
            throw new Rejected(Rejection::InUse, members: $preview);
        }
    }

    private function cleanup(MediaAsset $asset): void
    {
        if (!MediaRecords::removeFiles($this->files, $this->storage, $asset->id)) {
            $this->logger->error('Media cleanup required.', ['event' => 'media_cleanup_failed', 'assetId' => $asset->id]);
        }
    }

    private function asset(string $id): MediaAsset
    {
        return Uuid::isValid($id) ? ($this->entities->find(MediaAsset::class, $id) ?? throw new NotFoundHttpException()) : throw new NotFoundHttpException();
    }

    /** @return list<array{type: string, id: string, label: string, href: ?string}> */
    private function usages(string $id, bool $permittedOnly = true): array
    {
        $items = [];

        foreach ($this->providers as $provider) {
            array_push($items, ...$provider->usages($id, $permittedOnly));
        }

        usort($items, static fn (array $a, array $b): int => [$a['type'], $a['id'], $a['href']] <=> [$b['type'], $b['id'], $b['href']]);

        return $items;
    }

    /** @return array{items: list<array{type: string, id: string, label: string, href: ?string}>, revision: string} */
    private function usagePreview(string $id): array
    {
        return ['items' => $this->usages($id), 'revision' => hash('sha256', json_encode($this->usages($id, false), JSON_THROW_ON_ERROR))];
    }

    /** @param array<string, string> $current
     * @param array<string, mixed> $patch
     *
     * @return array<string, string> */
    private function merge(array $current, array $patch, string $field, bool $fixture): array
    {
        if (!array_key_exists($field, $patch)) {
            return $current;
        }

        if (!$patch[$field] instanceof \stdClass) {
            throw new Rejected(Rejection::Validation);
        }

        foreach (get_object_vars($patch[$field]) as $locale => $value) {
            if (!$fixture && \is_string($locale) && !$this->localized->editable($locale)) {
                if ($value instanceof \stdClass) {
                    $value = get_object_vars($value);
                }

                if (!\in_array($locale, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], true) || !LocalizedValues::echoes($current[$locale] ?? null, $value) || (\is_array($value) && [] !== $value)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => LocalizedValues::refusalCode([$locale])]]);
                }

                continue;
            }

            if (!\in_array($locale, ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], true) || (null !== $value && (!\is_string($value) || mb_strlen($value) > 500 || 1 === preg_match('/[\x00-\x1f\x7f]/', $value)))) {
                throw new Rejected(Rejection::Validation);
            }

            if (null === $value) {
                unset($current[$locale]);
            } else {
                $current[$locale] = $value;
            }
        }

        return $current;
    }
}
