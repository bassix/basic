<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

/** Absolute set dates override relative offsets; every writer and listing uses the same resolved instant. */
final readonly class DemoPublication
{
    /**
     * @param array<string, mixed> $row
     *
     * @return array{daysAgo: int, publishedAt: ?\DateTimeImmutable}
     */
    public static function read(array $row): array
    {
        $absolute = $row['publishedAt'] ?? null;
        $days = $row['daysAgo'] ?? (null !== $absolute ? 0 : null);

        if (!\is_int($days)) {
            throw new \InvalidArgumentException('A demo content needs daysAgo or publishedAt.');
        }

        if (null === $absolute) {
            return ['daysAgo' => $days, 'publishedAt' => null];
        }
        $datePattern = '/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/D';

        if (!\is_string($absolute) || 1 !== preg_match($datePattern, $absolute)) {
            throw new \InvalidArgumentException('Invalid demo publishedAt: use an ISO date or a timestamp with timezone.');
        }

        try {
            $date = new \DateTimeImmutable($absolute, new \DateTimeZone('UTC'));
        } catch (\Exception $error) {
            throw new \InvalidArgumentException('Invalid demo publishedAt.', $error->getCode(), previous: $error);
        }

        if (false !== \DateTimeImmutable::getLastErrors()) {
            throw new \InvalidArgumentException('Invalid demo publishedAt.');
        }

        return ['daysAgo' => $days, 'publishedAt' => $date->setTimezone(new \DateTimeZone('UTC'))];
    }

    /** @param array{daysAgo: int, publishedAt: ?\DateTimeImmutable} $row */
    public static function date(array $row, \DateTimeImmutable $now): \DateTimeImmutable
    {
        return $row['publishedAt'] ?? $now->modify(sprintf('%+d days', -$row['daysAgo']));
    }
}
