<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\TreePosition;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Query\QueryBuilder;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Lock\Exception\LockAcquiringException;
use Symfony\Component\Lock\LockFactory;

/** #773/22884: portable query builders, Symfony lease plus transactional revision CAS; no locking SQL. */
final class DbalTreeStore implements TreeStore
{
    /** @var list<string> */
    private array $activeKeys = [];

    public function __construct(private readonly EntityManagerInterface $em, private readonly Transaction $transaction, private readonly LockFactory $locks)
    {
    }

    public function run(string $key, callable $work, ?string $destination = null): mixed
    {
        $keys = null === $destination || $destination === $key ? [$key] : [$key, $destination];
        sort($keys, SORT_STRING);

        if ([] !== $this->activeKeys) {
            if ([] !== array_diff($keys, $this->activeKeys)) {
                throw new \LogicException('A consumer transaction may mutate only trees locked at the start.');
            }

            return $work();
        }
        $db = $this->em->getConnection();

        if ($db->isTransactionActive()) {
            throw new \LogicException('Start the consumer transaction through Trees::run().');
        }
        $leases = [];
        $deadline = hrtime(true) + 5_000_000_000;

        try {
            foreach ($keys as $tree) {
                $lease = $this->locks->createLock('tree:' . $tree, 900);

                while (!$lease->acquire()) {
                    if (hrtime(true) >= $deadline) {
                        throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1);
                    }
                    usleep(50_000);
                }
                $leases[] = $lease;
            }

            return $this->transaction->runWriting(function () use ($keys, $work, $db): mixed {
                $revisions = [];

                foreach ($keys as $tree) {
                    $revision = $db->createQueryBuilder()->select('revision')->from('tree_key')->where('tree_key = :key')->setParameter('key', $tree)->fetchOne();

                    if (false === $revision) {
                        $db->insert('tree_key', ['tree_key' => $tree, 'revision' => 0]);
                        $revision = 0;
                    }
                    $revisions[$tree] = (int) $revision;
                }
                $this->activeKeys = $keys;
                $result = $work();

                foreach ($revisions as $tree => $revision) {
                    $changed = $db->createQueryBuilder()->update('tree_key')->set('revision', 'revision + 1')
                        ->where('tree_key = :key AND revision = :revision')->setParameter('key', $tree)->setParameter('revision', $revision)->executeStatement();

                    if (1 !== $changed) {
                        throw new Rejected(Rejection::VersionConflict);
                    }
                }

                return $result;
            });
        } catch (LockAcquiringException $error) {
            throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
        } catch (\Throwable $error) {
            // Catch outside the transaction: PostgreSQL must be rolled back before returning a conflict.
            throw $error instanceof UniqueConstraintViolationException || Contention::in($error) ? new Rejected(Rejection::VersionConflict, previous: $error) : $error;
        } finally {
            $this->activeKeys = [];

            foreach (array_reverse($leases) as $lease) {
                $lease->release();
            }
        }
    }

    public function keys(): array
    {
        return array_values(array_map(strval(...), $this->em->getConnection()->createQueryBuilder()->select('tree_key')->from('tree_key')->orderBy('tree_key')->fetchFirstColumn()));
    }

    public function nodes(string $key): array
    {
        return $this->positions($this->query($key)->orderBy('n.lft')->addOrderBy('n.id'));
    }

    public function forests(array $keys): array
    {
        $forests = array_fill_keys($keys, []);

        if ([] === $keys) {
            return $forests;
        }
        $rows = $this->em->getConnection()->createQueryBuilder()->select('n.*')->from('tree_node', 'n')->where('n.tree_key IN (:keys)')->setParameter('keys', $keys, ArrayParameterType::STRING)->orderBy('n.tree_key')->addOrderBy('n.lft')->fetchAllAssociative();

        foreach ($rows as $row) {
            $forests[(string) $row['tree_key']][] = new TreePosition((string) $row['id'], null === $row['parent_id'] ? null : (string) $row['parent_id'], (int) $row['sort_order'], (int) $row['lft'], (int) $row['rgt'], (int) $row['depth']);
        }

        return $forests;
    }

    public function save(string $key, array $nodes): void
    {
        if (!in_array($key, $this->activeKeys, true)) {
            throw new \LogicException('Tree persistence requires its locked consumer transaction.');
        }
        $db = $this->em->getConnection();
        $existing = [];
        $changed = [];

        foreach ($this->nodes($key) as $node) {
            $existing[$node->id] = $node;
        }

        foreach ($nodes as $node) {
            $data = ['parent_id' => $node->parentId, 'sort_order' => $node->sortOrder, 'lft' => $node->lft, 'rgt' => $node->rgt, 'depth' => $node->depth];

            if (isset($existing[$node->id])) {
                if ($existing[$node->id] !== $node) {
                    $changed[$node->id] = $data;
                }
            } else {
                // Preorder inserts parents first. Existing IDs are never deleted/reinserted.
                $db->insert('tree_node', ['id' => $node->id, 'tree_key' => $key, ...$data]);
            }
            unset($existing[$node->id]);
        }

        // Bound network round trips and bind parameters (551 at most), including older SQLite limits.
        foreach (array_chunk($changed, 50, preserve_keys: true) as $batch) {
            $query = $db->createQueryBuilder()->update('tree_node');
            $parameters = [];
            $types = [];

            foreach (['parent_id', 'sort_order', 'lft', 'rgt', 'depth'] as $column) {
                $cases = [];

                foreach ($batch as $id => $row) {
                    $cases[] = 'WHEN ? THEN ?';
                    $parameters[] = $id;
                    $parameters[] = $row[$column];
                    $types[] = ParameterType::STRING;
                    $types[] = null === $row[$column] ? ParameterType::NULL : ('parent_id' === $column ? ParameterType::STRING : ParameterType::INTEGER);
                }
                $query->set($column, 'CASE id ' . implode(' ', $cases) . ' ELSE ' . $column . ' END');
            }
            $query->where('tree_key = ? AND id IN (' . implode(', ', array_fill(0, count($batch), '?')) . ')');
            $parameters[] = $key;
            $types[] = ParameterType::STRING;

            foreach (array_keys($batch) as $id) {
                $parameters[] = $id;
                $types[] = ParameterType::STRING;
            }
            $db->executeStatement($query->getSQL(), $parameters, $types);
        }

        foreach (array_keys($existing) as $id) {
            // Child promotion above happens before deletion, preserving consumer foreign keys.
            $db->delete('tree_node', ['tree_key' => $key, 'id' => $id]);
        }
    }

    public function subtree(string $key, string $id): array
    {
        return $this->positions($this->anchor($key, $id)->andWhere('n.lft >= a.lft AND n.rgt <= a.rgt')->orderBy('n.lft'));
    }

    public function ancestors(string $key, string $id, bool $includeSelf): array
    {
        $query = $this->anchor($key, $id)->andWhere('n.lft <= a.lft AND n.rgt >= a.rgt')->orderBy('n.lft');

        if (!$includeSelf) {
            $query->andWhere('n.id <> :id');
        }

        return $this->positions($query);
    }

    private function anchor(string $key, string $id): QueryBuilder
    {
        return $this->query($key)->innerJoin('n', 'tree_node', 'a', 'a.tree_key = n.tree_key AND a.id = :id')->setParameter('id', $id);
    }

    private function query(string $key): QueryBuilder
    {
        return $this->em->getConnection()->createQueryBuilder()->select('n.id', 'n.parent_id', 'n.sort_order', 'n.lft', 'n.rgt', 'n.depth')->from('tree_node', 'n')->where('n.tree_key = :key')->setParameter('key', $key);
    }

    /** @return list<TreePosition> */
    private function positions(QueryBuilder $query): array
    {
        return array_values(array_map(static fn (array $row): TreePosition => new TreePosition((string) $row['id'], null === $row['parent_id'] ? null : (string) $row['parent_id'], (int) $row['sort_order'], (int) $row['lft'], (int) $row['rgt'], (int) $row['depth']), $query->fetchAllAssociative()));
    }
}
