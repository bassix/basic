<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Domain\MediaFolder;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Uid\Uuid;

final readonly class FolderLookup
{
    public function __construct(private EntityManagerInterface $entities)
    {
    }

    public function get(mixed $id): ?MediaFolder
    {
        if (null === $id) {
            return null;
        }

        if (!is_string($id) || !Uuid::isValid($id)) {
            throw new Rejected(Rejection::Validation);
        }

        // Resolve from the database even when this request already holds a stale managed folder.
        return $this->entities->createQueryBuilder()->select('f')->from(MediaFolder::class, 'f')
            ->where('f.id = :id')->setParameter('id', strtolower($id))->getQuery()->setHint(Query::HINT_REFRESH, true)->getOneOrNullResult() ?? throw new NotFoundHttpException();
    }

    /** @return list<array{id: string, name: string}> */
    public function breadcrumbs(?MediaFolder $folder): array
    {
        return $folder instanceof MediaFolder ? $this->paths([$folder->id])[$folder->id] : [];
    }

    public function revision(): int
    {
        return (int) $this->entities->getConnection()->createQueryBuilder()->select('revision')->from('tree_key')->where('tree_key = :key')->setParameter('key', MediaFolder::TREE)->fetchOne();
    }

    /** Validate one parent and capture its revision together, without hydrating an ancestor chain.
     * @return array{revision: int, id: ?string} */
    public function parentSnapshot(?string $id): array
    {
        if (null === $id) {
            return ['revision' => $this->revision(), 'id' => null];
        }

        if (!Uuid::isValid($id)) {
            throw new Rejected(Rejection::Validation);
        }
        $row = $this->entities->getConnection()->createQueryBuilder()->select('f.id', 'f.parent_id AS folder_parent', 'f.parent_scope', 'n.parent_id', 'n.lft', 'n.rgt', 'n.depth', 'k.revision')
            ->from('media_folder', 'f')->leftJoin('f', 'tree_node', 'n', 'n.id = f.id AND n.tree_key = :key')->leftJoin('n', 'tree_key', 'k', 'k.tree_key = n.tree_key')
            ->where('f.id = :id')->setParameter('key', MediaFolder::TREE)->setParameter('id', strtolower($id))->fetchAssociative();

        if (false === $row) {
            throw new NotFoundHttpException();
        }

        if (null === $row['revision'] || $row['parent_id'] !== $row['folder_parent'] || $row['parent_scope'] !== ($row['parent_id'] ?? 'root') || (int) $row['lft'] >= (int) $row['rgt'] || (int) $row['depth'] > MediaFolder::MAX_DEPTH) {
            throw new Rejected(Rejection::TreeRepairRequired);
        }

        return ['revision' => (int) $row['revision'], 'id' => (string) $row['id']];
    }

    /** Bounded by the caller's page size and the forest's maximum depth; one query for every path.
     * @param list<string> $ids
     *
     * @return array<string, list<array{id: string, name: string}>> */
    public function paths(array $ids): array
    {
        $paths = array_fill_keys($ids, []);

        if ([] === $ids) {
            return $paths;
        }
        // Keep anchors first and retain missing metadata for safe rejection. SQLite must not reverse this into a forest-wide range join.
        $rows = $this->entities->getConnection()->createQueryBuilder()->select('a.id AS anchor', 'f.id', 'f.name')
            ->from('tree_node', 'a')->leftJoin('a', 'tree_node', 'n', 'n.tree_key = a.tree_key AND n.lft <= a.lft AND n.rgt >= a.rgt')
            ->leftJoin('n', 'media_folder', 'f', 'f.id = n.id')
            ->where('a.tree_key = :key AND a.id IN (:ids)')->setParameter('key', MediaFolder::TREE)->setParameter('ids', $ids, ArrayParameterType::STRING)
            ->orderBy('a.id')->addOrderBy('n.lft')->setMaxResults(count($ids) * (MediaFolder::MAX_DEPTH + 1) + 1)->fetchAllAssociative();

        foreach ($rows as $row) {
            if (null === $row['id'] || null === $row['name']) {
                throw new Rejected(Rejection::TreeRepairRequired);
            }
            $paths[(string) $row['anchor']][] = ['id' => (string) $row['id'], 'name' => (string) $row['name']];
        }

        foreach ($paths as $id => $path) {
            if ([] === $path || count($path) > MediaFolder::MAX_DEPTH + 1 || array_last($path)['id'] !== $id) {
                throw new Rejected(Rejection::TreeRepairRequired);
            }
        }

        return $paths;
    }

    /** @return array{id: string, parentId: ?string, sortOrder: int, lft: int, rgt: int, depth: int} */
    public function position(MediaFolder $folder): array
    {
        $row = $this->entities->getConnection()->createQueryBuilder()->select('n.*')->from('tree_node', 'n')
            ->where('n.tree_key = :key AND n.id = :id')->setParameter('key', MediaFolder::TREE)->setParameter('id', $folder->id)->fetchAssociative();

        if (false === $row || $row['parent_id'] !== $folder->parent?->id || $folder->parentScope !== ($row['parent_id'] ?? 'root') || (int) $row['lft'] >= (int) $row['rgt'] || (int) $row['depth'] > MediaFolder::MAX_DEPTH) {
            throw new Rejected(Rejection::TreeRepairRequired);
        }

        return ['id' => $folder->id, 'parentId' => $row['parent_id'], 'sortOrder' => (int) $row['sort_order'], 'lft' => (int) $row['lft'], 'rgt' => (int) $row['rgt'], 'depth' => (int) $row['depth']];
    }

    /** @return array<string, mixed> */
    public function item(MediaFolder $folder, ?int $revision = null): array
    {
        $node = $this->position($folder);

        return $folder->toItem() + ['breadcrumbs' => $this->breadcrumbs($folder), 'revision' => $revision ?? $this->revision(), 'depth' => $node['depth'], 'sortOrder' => $node['sortOrder'], 'hasChildren' => $node['rgt'] > $node['lft'] + 1];
    }
}
