<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

final readonly class PostPublicationDate
{
    public function __construct(private Connection $db)
    {
    }

    /**
     * Run before replacing the affected states in the same write scope.
     * Only the old states can tell us whether the shared date came from a plan.
     *
     * @param array<int,string> $locales
     */
    public function transition(string $id, array $locales, ?\DateTimeImmutable $publication = null, ?\DateTimeImmutable $schedule = null): ?string
    {
        [$date, $plans, $fixed] = $this->current($id);

        if ($fixed) {
            return $date;
        }

        foreach ($locales as $locale) {
            unset($plans[$locale]);
        }
        $utc = new \DateTimeZone('UTC');

        if ($schedule instanceof \DateTimeImmutable) {
            $plans[] = $schedule->setTimezone($utc)->format('Y-m-d H:i:s');
        }
        $next = $publication?->setTimezone($utc)->format('Y-m-d H:i:s') ?? ([] === $plans ? null : min($plans));

        if ($next !== $date) {
            $this->db->update('page', ['published_at' => $next], ['id' => $id], ['published_at' => Types::STRING, 'id' => Types::STRING]);
        }

        return $next;
    }

    /** Only a retained date can delay a publication made now. */
    public function retainedDate(string $id): ?string
    {
        [$date, , $fixed] = $this->current($id);

        return $fixed ? $date : null;
    }

    /** @return array{?string, array<string,string>, bool} */
    private function current(string $id): array
    {
        $rows = $this->db->fetchAllAssociative(
            'SELECT p.published_at, l.locale, l.state, l.publish_at FROM page p LEFT JOIN page_language_state l ON l.page_id = p.id WHERE p.id = ? AND p.type = ?',
            [$id, 'post'],
            [Types::STRING, Types::STRING],
        );

        if ([] === $rows) {
            return [null, [], true];
        }
        $date = $rows[0]['published_at'];
        $plans = [];

        foreach ($rows as $row) {
            if ('published' === $row['state'] && null !== $date) {
                return [$date, [], true];
            }

            if ('scheduled' === $row['state'] && null !== $row['publish_at']) {
                $plans[$row['locale']] = $row['publish_at'];
            }
        }

        if (null !== $date && !in_array($date, $plans, true)) {
            return [$date, [], true];
        }

        return [$date, $plans, false];
    }
}
