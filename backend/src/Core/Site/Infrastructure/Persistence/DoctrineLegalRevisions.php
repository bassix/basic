<?php

declare(strict_types=1);

namespace App\Core\Site\Infrastructure\Persistence;

use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Core\Site\Application\LegalRevisionConflict;
use App\Core\Site\Application\LegalRevisions;
use App\Core\Site\Domain\LegalRevision;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Symfony\Component\Uid\Uuid;

/**
 * DBAL only, no managed entities: a read builds a snapshot, a write is one compare-and-set statement whose row count is
 * checked. Timestamps are stored as UTC.
 */
final readonly class DoctrineLegalRevisions implements LegalRevisions
{
    private const string TABLE = 'legal_revision';

    private const string FORMAT = 'Y-m-d H:i:s';

    public function __construct(private Connection $db)
    {
    }

    public function find(string $id): ?LegalRevision
    {
        return $this->load(['id' => $id])[0] ?? null;
    }

    public function published(string $kind, string $locale): ?LegalRevision
    {
        return $this->load(['kind' => $kind, 'locale' => $locale, 'live' => 1])[0] ?? null;
    }

    public function history(string $kind, string $locale): array
    {
        return $this->load(['kind' => $kind, 'locale' => $locale], true);
    }

    public function current(): array
    {
        $latestDraft = '(SELECT MAX(d.version) FROM ' . self::TABLE . " d WHERE d.kind = r.kind AND d.locale = r.locale AND d.state = 'draft')";
        $rows = $this->db->executeQuery('SELECT r.* FROM ' . self::TABLE . ' r WHERE r.live = 1 OR (r.state = :draft AND r.version = ' . $latestDraft . ') ORDER BY r.kind, r.locale, r.version', ['draft' => LegalRevision::DRAFT])->fetchAllAssociative();

        return array_values(array_map($this->snapshot(...), $rows));
    }

    public function addDraft(string $kind, string $locale, string $title, string $body, string $authorId, \DateTimeImmutable $now, ?int $expectedBase = null): LegalRevision
    {
        $base = $this->published($kind, $locale)->version ?? 0;

        // the base is recorded as read here: a publication after this read leaves the draft outdated, never rebased
        if (null !== $expectedBase && $base !== $expectedBase) {
            throw new LegalRevisionConflict('The live revision is not the one the editor started from.');
        }
        $latest = $this->db->createQueryBuilder()->select('MAX(version)')->from(self::TABLE)->where('kind = :k')->andWhere('locale = :l')
            ->setParameter('k', $kind)->setParameter('l', $locale)->fetchOne();
        $composed = ComposedText::of($title);

        if ($composed !== $title) {
            LegalRevision::assertContent($title, $body);
        }
        $title = $composed;
        $draft = new LegalRevision(Uuid::v7()->toRfc4122(), $kind, $locale, (int) $latest + 1, LegalRevision::DRAFT, null, $title, $body, $authorId, 1, $now, null, $base, $now);

        try {
            $this->db->insert(self::TABLE, [
                'id'    => $draft->id, 'kind' => $kind, 'locale' => $locale, 'version' => $draft->version, 'state' => $draft->state, 'live' => null,
                'title' => $title, 'body' => $body, 'author_id' => $authorId, 'lock_version' => 1, 'created_at' => $this->format($now), 'published_at' => null, 'base_version' => $base, 'updated_at' => $this->format($now),
            ]);
        } catch (\Throwable $e) {
            throw $e instanceof UniqueConstraintViolationException || Contention::in($e) ? new LegalRevisionConflict('Another writer took this version number.', 0, $e) : $e;
        }

        return $draft;
    }

    public function reviseDraft(string $id, int $expectedVersion, string $title, string $body, \DateTimeImmutable $now): LegalRevision
    {
        LegalRevision::assertContent($title, $body);
        $composed = ComposedText::of($title);

        if ($composed !== $title) {
            LegalRevision::assertContent($composed, $body);
        }

        try {
            $changed = $this->db->update(self::TABLE, ['title' => $composed, 'body' => $body, 'lock_version' => $expectedVersion + 1, 'updated_at' => $this->format($now)], ['id' => $id, 'state' => LegalRevision::DRAFT, 'lock_version' => $expectedVersion]);
        } catch (\Throwable $e) {
            throw Contention::in($e) ? new LegalRevisionConflict('The draft is locked by another writer.', 0, $e) : $e;
        }

        return 1 === $changed ? $this->claimed($id) : throw new LegalRevisionConflict('The draft changed or was published meanwhile.');
    }

    public function publish(string $id, int $expectedVersion, \DateTimeImmutable $now): LegalRevision
    {
        $draft = $this->find($id);

        if (!$draft instanceof LegalRevision || LegalRevision::DRAFT !== $draft->state || $draft->lockVersion !== $expectedVersion) {
            throw new LegalRevisionConflict('The draft changed or was published meanwhile.');
        }

        try {
            return $this->db->transactional(function () use ($draft, $expectedVersion, $now): LegalRevision {
                // The live revision is retired only when it is exactly the base of the draft; any other live revision stays, the claim then meets the unique index and the draft is refused.
                $this->db->executeStatement(
                    'UPDATE ' . self::TABLE . ' SET live = NULL WHERE kind = :kind AND locale = :locale AND live = 1 AND version = :base',
                    ['kind' => $draft->kind, 'locale' => $draft->locale, 'base' => $draft->baseVersion],
                );
                $claimed = $this->db->update(
                    self::TABLE,
                    ['state' => LegalRevision::PUBLISHED, 'live' => 1, 'lock_version' => $expectedVersion + 1, 'published_at' => $this->format($now), 'updated_at' => $this->format($now)],
                    ['id' => $draft->id, 'state' => LegalRevision::DRAFT, 'lock_version' => $expectedVersion],
                );

                return 1 === $claimed ? $this->claimed($draft->id) : throw new LegalRevisionConflict('The draft changed or was published meanwhile.');
            });
        } catch (\Throwable $e) {
            // Another revision went live first, or the engine broke a deadlock or lock wait: the transaction is rolled back either way.
            throw $e instanceof UniqueConstraintViolationException || Contention::in($e) ? new LegalRevisionConflict('Another writer published this document first.', 0, $e) : $e;
        }
    }

    private function claimed(string $id): LegalRevision
    {
        return $this->find($id) ?? throw new LegalRevisionConflict('The revision no longer exists.');
    }

    private function format(\DateTimeImmutable $at): string
    {
        return $at->setTimezone(new \DateTimeZone('UTC'))->format(self::FORMAT);
    }

    /**
     * @param array<string, string|int> $criteria
     *
     * @return list<LegalRevision>
     */
    private function load(array $criteria, bool $newestFirst = false): array
    {
        $query = $this->db->createQueryBuilder()->select('*')->from(self::TABLE)->orderBy('version', $newestFirst ? 'DESC' : 'ASC');

        foreach ($criteria as $column => $value) {
            $query->andWhere($column . ' = :' . $column)->setParameter($column, $value);
        }

        return array_values(array_map($this->snapshot(...), $query->fetchAllAssociative()));
    }

    /** @param array<string, mixed> $row */
    private function snapshot(array $row): LegalRevision
    {
        $utc = new \DateTimeZone('UTC');
        $at = static fn (mixed $value): ?\DateTimeImmutable => null === $value ? null : new \DateTimeImmutable((string) $value, $utc);

        return new LegalRevision(
            (string) $row['id'],
            (string) $row['kind'],
            (string) $row['locale'],
            (int) $row['version'],
            (string) $row['state'],
            null === $row['live'] ? null : (int) $row['live'],
            (string) $row['title'],
            (string) $row['body'],
            (string) $row['author_id'],
            (int) $row['lock_version'],
            $at($row['created_at']) ?? throw new \UnexpectedValueException('created_at missing'),
            $at($row['published_at']),
            (int) $row['base_version'],
            $at($row['updated_at']),
        );
    }
}
