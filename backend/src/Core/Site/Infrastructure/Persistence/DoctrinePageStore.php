<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Lock\LockFactory;

/** A route-catalog lock precedes Trees::run and its existing transaction. No second tree engine. */
final class DoctrinePageStore implements PageStore
{
    private bool $active = false;
    private bool $fenced = false;
    private int $revision = 0;
    public function __construct(private readonly EntityManagerInterface $em, private readonly LockFactory $locks)
    {
    }
    public function all(): array
    {
        return array_values(array_map($this->hydrate(...), $this->em->getConnection()->createQueryBuilder()->select('*')->from('managed_page')->orderBy('id')->fetchAllAssociative()));
    }
    public function get(string $id): ?ManagedPage
    {
        $row = $this->em->getConnection()->createQueryBuilder()->select('*')->from('managed_page')->where('id = :id')->setParameter('id', $id)->fetchAssociative();

        return false === $row ? null : $this->hydrate($row);
    }
    public function save(ManagedPage $page): void
    {
        $this->writing();
        $data = ['owner_id' => $page->ownerId, 'kind' => $page->kind, 'labels' => json_encode($page->labels, \JSON_THROW_ON_ERROR), 'slugs' => json_encode($page->slugs, \JSON_THROW_ON_ERROR), 'content_id' => $page->contentId, 'members' => json_encode($page->members, \JSON_THROW_ON_ERROR), 'listing' => $page->listing, 'published' => $page->published, 'version' => $page->version, 'include_sub_listings' => $page->includeSubListings];

        if (!$this->get($page->id) instanceof ManagedPage) {
            $this->em->getConnection()->insert('managed_page', ['id' => $page->id, ...$data], ['published' => Types::BOOLEAN, 'include_sub_listings' => Types::BOOLEAN]);
        } else {
            $this->em->getConnection()->update('managed_page', $data, ['id' => $page->id], ['published' => Types::BOOLEAN, 'include_sub_listings' => Types::BOOLEAN]);
        }
    }
    public function remove(string $id): void
    {
        $this->writing();
        $this->em->getConnection()->delete('managed_page', ['id' => $id]);
    }
    public function fence(): void
    {
        $db = $this->em->getConnection();

        if (!$this->active || !$db->isTransactionActive()) {
            throw new \LogicException('Page writes require their route scope and existing write transaction.');
        }

        $changed = $db->createQueryBuilder()->update('managed_page_catalog')->set('revision', 'revision + 1')
            ->where('id = 1 AND revision = :revision')->setParameter('revision', $this->revision)->executeStatement();

        if (1 !== $changed) {
            throw new Rejected(Rejection::VersionConflict);
        }
        // The database holds this row until the existing transaction commits or rolls back, even after lease loss.
        ++$this->revision;
        $this->fenced = true;
    }
    public function run(callable $work): mixed
    {
        if ($this->active) {
            $revision = $this->revision;
            $fenced = $this->fenced;

            try {
                return $work();
            } catch (\Throwable $error) {
                // The inner tree transaction has rolled back its fence along with the refused item.
                $this->revision = $revision;
                $this->fenced = $fenced;

                throw $error;
            }
        }
        $lock = $this->locks->createLock('managed-page-routes', 900);
        $until = hrtime(true) + 5_000_000_000;

        while (!$lock->acquire()) {
            if (hrtime(true) >= $until) {
                throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1);
            }
            usleep(50_000);
        }

        try {
            $revision = $this->em->getConnection()->createQueryBuilder()->select('revision')->from('managed_page_catalog')->where('id = 1')->fetchOne();

            if (false === $revision) {
                throw new Rejected(Rejection::StoreUnavailable);
            }
            $this->revision = (int) $revision;
            $this->active = true;

            return $work();
        } catch (\Throwable $error) {
            // The consumer transaction has rolled back before translating an engine serialization/deadlock failure.
            throw Contention::in($error) ? new Rejected(Rejection::VersionConflict, previous: $error) : $error;
        } finally {
            $this->active = false;
            $this->fenced = false;
            $lock->release();
        }
    }
    private function writing(): void
    {
        if (!$this->active || !$this->fenced || !$this->em->getConnection()->isTransactionActive()) {
            throw new \LogicException('Page persistence requires its transaction fence.');
        }
    }

    /** @param array<string, mixed> $row */
    private function hydrate(array $row): ManagedPage
    {
        try {
            /** @var array<string, string> $labels */
            $labels = json_decode((string) $row['labels'], true, 8, \JSON_THROW_ON_ERROR);

            /** @var array<string, array{slug: string, automatic: bool}> $slugs */
            $slugs = json_decode((string) $row['slugs'], true, 8, \JSON_THROW_ON_ERROR);

            /** @var list<string> $members */
            $members = json_decode((string) $row['members'], true, 8, \JSON_THROW_ON_ERROR);

            return new ManagedPage((string) $row['id'], (string) $row['owner_id'], (string) $row['kind'], $labels, $slugs, null === $row['content_id'] ? null : (string) $row['content_id'], $members, (string) $row['listing'], \in_array($row['published'], [true, 1, '1', 't', 'true'], true), (int) $row['version'], \in_array($row['include_sub_listings'], [true, 1, '1', 't', 'true'], true));
        } catch (\JsonException|\InvalidArgumentException|\TypeError $error) {
            throw new Rejected(Rejection::StoreUnavailable, previous: $error);
        }
    }
}
