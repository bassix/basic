<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaFolders;
use App\Core\Media\Application\MediaSearchText;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Uid\Uuid;

final readonly class DoctrineMediaFolders implements MediaFolders
{
    /** @param iterable<MediaUsageProvider> $providers */
    public function __construct(private EntityManagerInterface $entities, private MediaWriteLock $lock, private FolderLookup $folders, private Clock $clock, private Trees $trees, private MediaRecords $records, #[AutowireIterator('app.media_usage')] private iterable $providers = [])
    {
    }

    public function read(?string $id, string $parent = 'root', string $query = '', string $scope = 'folder', int $page = 1, int $limit = 20): array
    {
        if (null !== $id) {
            $revision = $this->folders->revision();
            $folder = $this->folders->get($id) ?? throw new \LogicException();
            $item = $this->folders->item($folder, $revision);

            if ($revision !== $this->folders->revision()) {
                throw new Rejected(Rejection::VersionConflict);
            }

            return $item;
        }
        $snapshot = $this->folders->parentSnapshot('root' === $parent ? null : $parent);
        $revision = $snapshot['revision'];

        if (!in_array($scope, ['folder', 'all'], true) || $page < 1 || $page > 999999 || $limit < 1 || $limit > 100 || mb_strlen($query) > 200) {
            throw new Rejected(Rejection::Validation);
        }
        $qb = $this->entities->getConnection()->createQueryBuilder()->from('media_folder', 'f')
            ->innerJoin('f', 'tree_node', 'n', 'n.id = f.id AND n.tree_key = :tree')->setParameter('tree', MediaFolder::TREE);

        if ('folder' === $scope) {
            if (null === $snapshot['id']) {
                $qb->andWhere('n.parent_id IS NULL');
            } else {
                $qb->andWhere('n.parent_id = :parent')->setParameter('parent', $snapshot['id']);
            }
        }

        if ('' !== $query) {
            $qb->andWhere("f.name_lower LIKE :query ESCAPE '!'")->setParameter('query', '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], MediaSearchText::normalize($query)) . '%');
        }
        $counter = clone $qb;
        $total = (int) $counter->select('COUNT(f.id)')->fetchOne();
        $rows = $qb->select('f.*', 'n.parent_id AS tree_parent', 'n.sort_order', 'n.depth', 'n.lft', 'n.rgt')
            ->orderBy('all' === $scope ? 'n.lft' : 'n.sort_order', 'ASC')->addOrderBy('f.id', 'ASC')
            ->setFirstResult(($page - 1) * $limit)->setMaxResults($limit)->fetchAllAssociative();
        $paths = $this->folders->paths(array_column($rows, 'id'));

        if ($revision !== $this->folders->revision()) {
            throw new Rejected(Rejection::VersionConflict);
        }
        $items = array_map(static fn (array $row): array => [
            'id'        => (string) $row['id'], 'parentId' => $row['tree_parent'], 'name' => (string) $row['name'], 'version' => (int) $row['version'],
            'createdAt' => new \DateTimeImmutable((string) $row['created_at'])->format(DATE_ATOM), 'breadcrumbs' => $paths[$row['id']],
            'revision'  => $revision, 'depth' => (int) $row['depth'], 'sortOrder' => (int) $row['sort_order'], 'hasChildren' => (int) $row['rgt'] > (int) $row['lft'] + 1,
        ], $rows);

        return ['items' => $items, 'total' => $total, 'page' => $page, 'pages' => max(1, (int) ceil($total / $limit)), 'revision' => $revision];
    }

    public function change(?string $id, ?array $body, ?int $version = null, bool $confirm = false, ?string $revision = null, bool $recursive = false, string $actor = 'system'): ?array
    {
        return $this->run(function () use ($id, $body, $version, $confirm, $revision, $recursive, $actor): ?array {
            $folder = null === $id ? null : $this->folders->get($id);

            if ($folder instanceof MediaFolder) {
                $this->entities->refresh($folder);
                $this->folders->position($folder);
            }

            if (null === $body) {
                if (!$folder instanceof MediaFolder) {
                    throw new Rejected(Rejection::Validation);
                }
                $this->version($folder, $version);

                return $this->delete($folder, $recursive && $confirm, $revision, false, $actor);
            }

            if ([] !== array_diff(array_keys($body), null === $id ? ['name', 'parentId'] : ['name', 'version']) || !is_string($body['name'] ?? null)) {
                throw new Rejected(Rejection::Validation);
            }

            if ($folder instanceof MediaFolder) {
                $this->version($folder, is_int($body['version'] ?? null) ? $body['version'] : null);
            }
            $parent = $folder instanceof MediaFolder ? $folder->parent : $this->folders->get($body['parentId'] ?? null);

            if (!$folder instanceof MediaFolder) {
                $count = (int) $this->entities->getConnection()->createQueryBuilder()->select('COUNT(id)')->from('media_folder')->fetchOne();

                if ($count >= MediaFolder::MAX_FOLDERS || ($parent instanceof MediaFolder && $this->folders->position($parent)['depth'] >= MediaFolder::MAX_DEPTH)) {
                    throw new Rejected(Rejection::Validation);
                }
            }

            try {
                // Validate against a temporary value before mutating any managed entity.
                $candidate = new MediaFolder($folder->id ?? Uuid::v7()->toRfc4122(), $parent, $body['name'], $this->clock->now());
            } catch (\DomainException) {
                throw new Rejected(Rejection::Validation);
            }
            $other = $this->entities->getRepository(MediaFolder::class)->findOneBy(['parentScope' => $candidate->parentScope, 'nameLower' => $candidate->nameLower]);

            if (null !== $other && $other->id !== $candidate->id) {
                throw new Rejected(Rejection::NameConflict);
            }

            if (!$folder instanceof MediaFolder) {
                $folder = $candidate;
                $this->trees->insertChild(MediaFolder::TREE, $folder->id, $parent?->id);
                $this->entities->persist($folder);
            } elseif ($folder->name !== $candidate->name) {
                $folder->rename($candidate->name);
                $folder->incrementVersion();
            }
            $this->entities->flush();

            return $this->folders->item($folder, $this->folders->revision() + 1);
        });
    }

    public function deletionPreview(string $id, int $version): array
    {
        return $this->run(function () use ($id, $version): array {
            $folder = $this->folders->get($id) ?? throw new \LogicException();
            $this->entities->refresh($folder);
            $this->version($folder, $version);

            return $this->delete($folder, false, null, true, 'system') ?? throw new \LogicException();
        }, true);
    }

    public function move(string $id, array $body): array
    {
        if ([] !== array_diff(array_keys($body), ['revision', 'targetId', 'position']) || !is_int($body['revision'] ?? null) || $body['revision'] < 0 || !array_key_exists('targetId', $body) || !in_array($body['position'] ?? null, ['before', 'after', 'inside'], true) || (null === $body['targetId'] && 'inside' !== $body['position'])) {
            throw new Rejected(Rejection::Validation);
        }

        return $this->run(function () use ($id, $body): array {
            if ($body['revision'] !== $this->folders->revision()) {
                throw new Rejected(Rejection::VersionConflict);
            }
            $folder = $this->folders->get($id) ?? throw new \LogicException();
            $source = $this->folders->position($folder);
            $target = $this->folders->get($body['targetId']);
            $destination = $target instanceof MediaFolder ? $this->folders->position($target) : null;

            if (null !== $destination && $destination['lft'] >= $source['lft'] && $destination['rgt'] <= $source['rgt']) {
                throw new Rejected(Rejection::Validation);
            }
            $parent = 'inside' === $body['position'] ? $target : $target?->parent;
            $parentDepth = $parent instanceof MediaFolder ? $this->folders->position($parent)['depth'] : -1;
            $height = (int) $this->entities->getConnection()->createQueryBuilder()->select('MAX(depth)')->from('tree_node')
                ->where('tree_key = :tree AND lft >= :left AND rgt <= :right')->setParameter('tree', MediaFolder::TREE)->setParameter('left', $source['lft'])->setParameter('right', $source['rgt'])->fetchOne() - $source['depth'];

            if ($parentDepth + 1 + $height > MediaFolder::MAX_DEPTH) {
                throw new Rejected(Rejection::Validation);
            }
            $other = $this->entities->getRepository(MediaFolder::class)->findOneBy(['parentScope' => $parent->id ?? 'root', 'nameLower' => $folder->nameLower]);

            if (null !== $other && $other->id !== $folder->id) {
                throw new Rejected(Rejection::NameConflict);
            }
            $before = 'before' === $body['position'] ? $target?->id : null;

            if ('after' === $body['position'] && null !== $destination) {
                $siblings = $this->entities->getConnection()->createQueryBuilder()->select('id')->from('tree_node')
                    ->where('tree_key = :tree AND sort_order > :position AND id <> :source')->setParameter('tree', MediaFolder::TREE)->setParameter('position', $destination['sortOrder'])->setParameter('source', $id);
                $parent instanceof MediaFolder ? $siblings->andWhere('parent_id = :parent')->setParameter('parent', $parent->id) : $siblings->andWhere('parent_id IS NULL');
                $next = $siblings->orderBy('sort_order')->addOrderBy('id')->setMaxResults(1)->fetchOne();
                $before = false === $next ? null : (string) $next;
            }
            $this->trees->moveSubtree(MediaFolder::TREE, $folder->id, $parent?->id, $before);
            $folder->promote($parent, $folder->name);
            $this->entities->flush();

            return $this->folders->item($folder, $this->folders->revision() + 1);
        });
    }

    /** @template T
     * @param callable(): T $work
     *
     * @return T */
    private function run(callable $work, bool $readOnly = false): mixed
    {
        try {
            return $this->lock->run(function () use ($work, $readOnly): mixed {
                $checked = function () use ($work): mixed {
                    $db = $this->entities->getConnection();
                    $state = $db->createQueryBuilder()->select('COUNT(f.id) AS folders', 'COUNT(n.id) AS attached', 'MAX(n.depth) AS depth', "SUM(CASE WHEN COALESCE(f.parent_id, 'root') <> COALESCE(n.parent_id, 'root') OR f.parent_scope <> COALESCE(n.parent_id, 'root') THEN 1 ELSE 0 END) AS mismatches")
                        ->from('media_folder', 'f')->leftJoin('f', 'tree_node', 'n', 'n.id = f.id AND n.tree_key = :tree')->setParameter('tree', MediaFolder::TREE)->fetchAssociative();
                    $nodes = (int) $db->createQueryBuilder()->select('COUNT(id)')->from('tree_node')->where('tree_key = :tree')->setParameter('tree', MediaFolder::TREE)->fetchOne();

                    if (false === $state || (int) $state['folders'] !== (int) $state['attached'] || (int) $state['folders'] !== $nodes || $nodes > MediaFolder::MAX_FOLDERS || (int) $state['depth'] > MediaFolder::MAX_DEPTH || (int) $state['mismatches'] > 0 || [] !== $this->trees->check(MediaFolder::TREE)) {
                        throw new Rejected(Rejection::TreeRepairRequired);
                    }

                    return $work();
                };

                // The shared media lock serializes previews with all folder and asset mutations.
                return $this->recorded(fn (): mixed => $readOnly ? $this->entities->wrapInTransaction($checked) : $this->trees->run(MediaFolder::TREE, $checked));
            });
        } catch (Rejected $error) {
            if ($error->getPrevious() instanceof \Throwable && Contention::in($error->getPrevious())) {
                throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
            }

            throw $error;
        } catch (\DomainException|\InvalidArgumentException) {
            throw new Rejected(Rejection::Validation);
        }
    }

    /** @template T
     * @param callable(): T $transaction
     *
     * @return T */
    private function recorded(callable $transaction): mixed
    {
        try {
            $result = $transaction();
        } catch (\Throwable $error) {
            $this->records->discard();

            throw $error;
        }
        // Project the committed trash state and detached folder IDs while still under the media lock.
        $this->records->flush();

        return $result;
    }

    private function version(MediaFolder $folder, ?int $version): void
    {
        if (null === $version || $version < 1) {
            throw new Rejected(Rejection::Validation);
        }

        if ($folder->version !== $version) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $folder->version]);
        }
    }

    /** @return array<string, mixed>|null */
    private function delete(MediaFolder $folder, bool $recursive, ?string $revision, bool $previewOnly, string $actor): ?array
    {
        $position = $this->folders->position($folder);

        /** @var list<string> $ids */
        $ids = $this->entities->getConnection()->createQueryBuilder()->select('id')->from('tree_node')
            ->where('tree_key = :tree AND lft >= :left AND rgt <= :right')->setParameter('tree', MediaFolder::TREE)
            ->setParameter('left', $position['lft'])->setParameter('right', $position['rgt'])->orderBy('depth', 'DESC')->addOrderBy('id')->fetchFirstColumn();

        /** @var list<MediaFolder> $subtree */
        $subtree = $this->entities->createQueryBuilder()->select('f')->from(MediaFolder::class, 'f')
            ->where('f.id IN (:ids)')->setParameter('ids', $ids)->orderBy('f.id')
            ->getQuery()->setHint(Query::HINT_REFRESH, true)->getResult();
        $digest = hash_init('sha256');
        hash_update($digest, json_encode([$this->folders->revision(), array_map(static fn (MediaFolder $item): array => $item->toItem(), $subtree)], JSON_THROW_ON_ERROR));
        $counts = ['folderCount' => count($ids), 'assetCount' => 0, 'usedCount' => 0, 'trashedCount' => 0];
        $used = [];
        $after = '';

        do {
            $assets = $this->assetsIn($ids, $after);

            foreach ($assets as $asset) {
                $after = $asset->id;
                $usages = [];
                $visible = [];

                if (!$asset->trashed) {
                    foreach ($this->providers as $provider) {
                        array_push($usages, ...$provider->usages($asset->id, false));
                        array_push($visible, ...$provider->usages($asset->id));
                    }
                    usort($usages, static fn (array $a, array $b): int => [$a['type'], $a['id'], $a['href']] <=> [$b['type'], $b['id'], $b['href']]);
                    ++$counts['assetCount'];

                    if ([] !== $usages) {
                        ++$counts['usedCount'];

                        if ([] !== $visible) {
                            $used[] = ['id' => $asset->id, 'items' => $visible, 'revision' => hash('sha256', json_encode($usages, JSON_THROW_ON_ERROR))];
                        }
                    }
                } else {
                    ++$counts['trashedCount'];
                }
                hash_update($digest, json_encode([$asset->id, $asset->version, $usages], JSON_THROW_ON_ERROR));
                $this->entities->detach($asset);
            }
        } while (200 === count($assets));
        $preview = $counts + ['contentRevision' => hash_final($digest), 'assets' => $used];

        if ($previewOnly) {
            return $preview;
        }

        if ($recursive && $revision !== $preview['contentRevision']) {
            throw new Rejected(Rejection::VersionConflict);
        }

        if (!$recursive && (count($ids) > 1 || $counts['assetCount'] + $counts['trashedCount'] > 0)) {
            throw new Rejected(Rejection::FolderNotEmpty, members: $preview);
        }
        $after = '';

        do {
            $assets = $this->assetsIn($ids, $after);

            foreach ($assets as $asset) {
                $after = $asset->id;
                $asset->formerFolderName = $asset->folder?->name;
                $asset->folder = null;

                if (!$asset->trashed) {
                    $asset->trash(MediaReleaseEvidence::forAsset($asset, null, $actor, $this->clock) + ['reason' => 'folder-trash']);
                } else {
                    $asset->incrementVersion();
                }
                $this->records->defer($asset->id);
            }
            $this->entities->flush();

            foreach ($assets as $asset) {
                $this->entities->detach($asset);
            }
        } while (200 === count($assets));
        // Children first: no promotion, collision renaming or foreign-key cascade can lose a file.
        $byId = [];

        foreach ($subtree as $item) {
            $byId[$item->id] = $item;
        }

        foreach ($ids as $id) {
            $this->entities->remove($byId[$id]);
            $this->entities->flush();
            $this->trees->delete(MediaFolder::TREE, $id, TreeChildPolicy::MoveUp);
        }

        return $recursive ? $counts : null;
    }

    /** @param list<string> $ids
     * @return list<MediaAsset> */
    private function assetsIn(array $ids, string $after): array
    {
        return $this->entities->createQueryBuilder()->select('a')->from(MediaAsset::class, 'a')
            ->where('IDENTITY(a.folder) IN (:ids) AND a.id > :after')->setParameter('ids', $ids)->setParameter('after', $after)
            ->orderBy('a.id')->setMaxResults(200)->getQuery()->setHint(Query::HINT_REFRESH, true)->getResult();
    }
}
