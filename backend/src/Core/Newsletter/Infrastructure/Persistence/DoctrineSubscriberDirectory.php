<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\SubscriberDirectory;
use App\Core\Newsletter\Application\SubscriberFilter;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\CustomerFilter;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Shared\Infrastructure\Persistence\CustomerMatch;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Query;

final readonly class DoctrineSubscriberDirectory implements SubscriberDirectory
{
    private const int BATCH = 500;

    private const string FIELDS = 's.id AS id, s.email AS email, s.name AS name, s.status AS status, s.locale AS locale, s.createdAt AS createdAt, s.confirmedAt AS confirmedAt, s.unsubscribedAt AS unsubscribedAt';

    public function __construct(private EntityManagerInterface $em)
    {
    }

    public function page(SubscriberFilter $filter, int $page, int $limit): array
    {
        [$where, $parameters] = $this->where($filter);
        $rows = $this->query('SELECT ' . self::FIELDS . ' FROM ' . Subscriber::class . ' s' . $where . ' ORDER BY s.createdAt DESC, s.id ASC', $parameters)
            ->setFirstResult(($page - 1) * $limit)->setMaxResults($limit)->getResult();
        [$conditions, $others] = $this->conditions($filter);
        $counts = $this->countByStatus($conditions, $others);
        $total = null === $filter->status ? array_sum($counts) - $counts[SubscriberStatus::Trash->value] : $counts[$filter->status];

        return ['items' => array_values(array_map($this->row(...), $rows)), 'total' => $total, 'counts' => $counts, 'totals' => $this->countByStatus()];
    }

    public function count(SubscriberFilter $filter): int
    {
        [$where, $parameters] = $this->where($filter);

        return (int) $this->query('SELECT COUNT(s.id) FROM ' . Subscriber::class . ' s' . $where, $parameters)->getSingleScalarResult();
    }

    public function all(SubscriberFilter $filter): \Generator
    {
        [$where, $parameters] = $this->where($filter);

        for ($offset = 0;; $offset += self::BATCH) {
            $rows = $this->query('SELECT ' . self::FIELDS . ' FROM ' . Subscriber::class . ' s' . $where . ' ORDER BY s.createdAt ASC, s.id ASC', $parameters)
                ->setFirstResult($offset)->setMaxResults(self::BATCH)->getResult();

            foreach ($rows as $row) {
                yield $this->row($row);
            }

            if (\count($rows) < self::BATCH) {
                return;
            }
        }
    }

    /**
     * @param list<string>         $conditions
     * @param array<string, mixed> $parameters
     *
     * @return array<string, int>
     */
    private function countByStatus(array $conditions = [], array $parameters = []): array
    {
        $counts = array_fill_keys(array_map(static fn (SubscriberStatus $status): string => $status->value, SubscriberStatus::cases()), 0);
        $where = [] === $conditions ? '' : ' WHERE ' . implode(' AND ', $conditions);

        foreach ($this->query('SELECT s.status AS status, COUNT(s.id) AS n FROM ' . Subscriber::class . ' s' . $where . ' GROUP BY s.status', $parameters)->getResult() as $row) {
            $counts[$row['status'] instanceof SubscriberStatus ? $row['status']->value : $row['status']] = (int) $row['n'];
        }

        return $counts;
    }

    /** @return array{0: string, 1: array<string, mixed>} */
    private function where(SubscriberFilter $filter): array
    {
        [$conditions, $parameters] = $this->conditions($filter);
        $conditions[] = 's.status ' . ('trash' === $filter->status ? '=' : '<>') . ' :trash';
        $parameters['trash'] = SubscriberStatus::Trash;

        if (null !== $filter->status) {
            $conditions[] = 's.status = :status';
            $parameters['status'] = SubscriberStatus::from($filter->status);
        }

        return [' WHERE ' . implode(' AND ', $conditions), $parameters];
    }

    /**
     * Every filter but the status.
     *
     * @return array{0: list<string>, 1: array<string, mixed>}
     */
    private function conditions(SubscriberFilter $filter): array
    {
        $conditions = [];
        $parameters = [];

        if ($filter->customer instanceof CustomerFilter) {
            $conditions[] = CustomerMatch::dql('s.email', $filter->customer);
            $parameters += $filter->customer->parameters();
        }

        if (null !== $filter->locale) {
            $conditions[] = 's.locale = :locale';
            $parameters['locale'] = $filter->locale;
        }

        if (null !== $filter->source) {
            $conditions[] = 'EXISTS (SELECT 1 FROM ' . ConsentRecord::class . ' c WHERE c.subscriberId = s.id AND c.source = :source)';
            $parameters['source'] = $filter->source;
        }

        if (null !== $filter->list) {
            $conditions[] = 'EXISTS (SELECT 1 FROM ' . ListMembership::class . ' m WHERE m.subscriberId = s.id AND m.listId = :list)';
            $parameters['list'] = $filter->list;
        }

        if ($filter->from instanceof \DateTimeImmutable) {
            $conditions[] = 's.createdAt >= :from';
            $parameters['from'] = $filter->from;
        }

        if ($filter->to instanceof \DateTimeImmutable) {
            $conditions[] = 's.createdAt < :to';
            $parameters['to'] = $filter->to;
        }

        if (null !== $filter->search) {
            $conditions[] = "s.email LIKE :search ESCAPE '!'";
            $parameters['search'] = '%' . strtr(mb_strtolower(ComposedText::of($filter->search)), ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
        }

        return [$conditions, $parameters];
    }

    /**
     * @param array<string, mixed> $parameters
     *
     * @return Query<mixed, mixed>
     */
    private function query(string $dql, array $parameters): Query
    {
        $query = $this->em->createQuery($dql);

        foreach ($parameters as $name => $value) {
            $query->setParameter($name, $value);
        }

        return $query;
    }

    /**
     * @param array<string, mixed> $row
     *
     * @return array<string, string|null>
     */
    private function row(array $row): array
    {
        $format = static fn (mixed $at): ?string => $at instanceof \DateTimeInterface ? $at->format(\DATE_ATOM) : null;

        return [
            'id'        => $row['id'], 'email' => $row['email'], 'name' => $row['name'], 'status' => $row['status'] instanceof SubscriberStatus ? $row['status']->value : $row['status'], 'locale' => $row['locale'],
            'createdAt' => $format($row['createdAt']), 'confirmedAt' => $format($row['confirmedAt']), 'unsubscribedAt' => $format($row['unsubscribedAt']),
        ];
    }
}
