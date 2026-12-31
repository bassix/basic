<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Persistence;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeRoot;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Lock\Exception\LockAcquiringException;
use Symfony\Component\Lock\LockFactory;

final class DbalTreeRootStore implements TreeRootStore
{
    private ?string $activeConsumer = null;

    public function __construct(private readonly EntityManagerInterface $em, private readonly Transaction $transaction, private readonly Trees $trees, private readonly LockFactory $locks)
    {
    }

    public function roots(string $consumer): array
    {
        return array_values(array_map($this->hydrate(...), $this->em->getConnection()->createQueryBuilder()->select('*')->from('tree_root')->where('consumer = :consumer')->setParameter('consumer', $consumer)->orderBy('sort_order')->addOrderBy('tree_key')->fetchAllAssociative()));
    }

    public function find(string $key): ?TreeRoot
    {
        $row = $this->em->getConnection()->createQueryBuilder()->select('*')->from('tree_root')->where('tree_key = :key')->setParameter('key', $key)->fetchAssociative();

        return false === $row ? null : $this->hydrate($row);
    }

    public function revision(string $consumer): int
    {
        $value = $this->em->getConnection()->createQueryBuilder()->select('revision')->from('tree_root_catalog')->where('consumer = :consumer')->setParameter('consumer', $consumer)->fetchOne();

        if (false === $value) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        return (int) $value;
    }

    public function treeRevision(string $key): int
    {
        return (int) $this->em->getConnection()->createQueryBuilder()->select('revision')->from('tree_key')->where('tree_key = :key')->setParameter('key', $key)->fetchOne();
    }

    public function run(string $consumer, int $expected, ?string $key, callable $work): mixed
    {
        if (null !== $this->activeConsumer) {
            throw new \LogicException('Root catalog mutations must start before the structural transaction.');
        }
        $lock = $this->locks->createLock('tree-root-catalog:' . $consumer, 900);
        $deadline = hrtime(true) + 5_000_000_000;

        try {
            while (!$lock->acquire()) {
                if (hrtime(true) >= $deadline) {
                    throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1);
                }
                usleep(50_000);
            }
        } catch (LockAcquiringException $error) {
            throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $error);
        }

        try {
            $mutate = function () use ($consumer, $expected, $work): mixed {
                if ($expected < 0 || $this->revision($consumer) !== $expected) {
                    throw new Rejected(Rejection::VersionConflict);
                }
                $this->activeConsumer = $consumer;
                $result = $work();
                $changed = $this->em->getConnection()->createQueryBuilder()->update('tree_root_catalog')->set('revision', 'revision + 1')->where('consumer = :consumer AND revision = :expected')->setParameter('consumer', $consumer)->setParameter('expected', $expected)->executeStatement();

                if (1 !== $changed) {
                    throw new Rejected(Rejection::VersionConflict);
                }

                return $result;
            };

            return null === $key ? $this->transaction->runWriting($mutate) : $this->trees->run($key, $mutate);
        } catch (\Throwable $error) {
            throw $error instanceof UniqueConstraintViolationException || Contention::in($error) ? new Rejected(Rejection::VersionConflict, previous: $error) : $error;
        } finally {
            $this->activeConsumer = null;
            $lock->release();
        }
    }

    public function save(TreeRoot $root): void
    {
        $this->writing($root->consumer);
        $current = $this->find($root->id);
        $db = $this->em->getConnection();
        $data = ['labels' => json_encode($root->labels, \JSON_THROW_ON_ERROR), 'sort_order' => $root->sortOrder];

        if (!$current instanceof TreeRoot) {
            $db->insert('tree_root', ['tree_key' => $root->id, 'consumer' => $root->consumer, 'purpose' => $root->purpose, ...$data]);
        } else {
            if ($current->consumer !== $root->consumer || $current->purpose !== $root->purpose) {
                throw new \LogicException('Root ownership is immutable.');
            }
            $db->update('tree_root', $data, ['tree_key' => $root->id]);
        }
    }

    public function remove(string $key): void
    {
        $root = $this->find($key) ?? throw new Rejected(Rejection::InvalidRequest);
        $this->writing($root->consumer);
        $this->em->getConnection()->delete('tree_root', ['tree_key' => $key]);
    }

    private function writing(string $consumer): void
    {
        if ($consumer !== $this->activeConsumer) {
            throw new \LogicException('Root persistence requires its catalog transaction.');
        }
    }

    /** @param array<string, mixed> $row */
    private function hydrate(array $row): TreeRoot
    {
        $labels = json_decode((string) $row['labels'], true, 8, \JSON_THROW_ON_ERROR);

        if (!\is_array($labels)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }
        $names = [];

        foreach ($labels as $locale => $label) {
            if (!\is_string($locale) || !\is_string($label)) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $names[$locale] = $label;
        }

        return new TreeRoot((string) $row['tree_key'], (string) $row['consumer'], (string) $row['purpose'], $names, (int) $row['sort_order']);
    }
}
