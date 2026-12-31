<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\PageTargets;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Domain\ContentContacts;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Contracts\Service\ResetInterface;

/** Compatibility adapter for the unchanged block contract's page fields. */
final class DbalPageTargets implements PageTargets, ResetInterface
{
    /** @var array<string, array<string, array{href: string, title: string}>> */
    private array $targets = [];

    public function __construct(private readonly Connection $db, private readonly Clock $clock, private readonly PublishedTypes $types)
    {
    }

    public function exists(string $id): bool
    {
        return false !== $this->db->fetchOne('SELECT id FROM page WHERE id = ?', [$id]);
    }

    public function publicForIds(string $locale, array $ids): array
    {
        if ([] === $ids) {
            return [];
        }

        return $this->resolve($locale, array_values(array_unique($ids)));
    }

    public function public(string $locale): array
    {
        return $this->targets[$locale] ??= $this->resolve($locale);
    }

    public function reset(): void
    {
        $this->targets = [];
    }

    /** @param list<string>|null $ids
     * @return array<string,array{href:string,title:string}> */
    private function resolve(string $locale, ?array $ids = null): array
    {
        $targets = [];

        foreach ($this->db->fetchAllAssociative('SELECT p.id, p.type, p.published_at, p.visible_from, p.visible_until, s.fields, r.path FROM page p JOIN page_path r ON r.page_id = p.id AND r.locale = ? AND r.current = ? JOIN page_language_state l ON l.page_id = p.id AND l.locale = r.locale AND l.state = ? JOIN page_snapshot s ON s.id = l.published_snapshot_id AND s.page_id = p.id AND s.locale = l.locale AND s.kind = l.state WHERE p.trashed = ? AND ' . $this->types->sql() . '' . (null === $ids ? '' : ' AND p.id IN (?)'), [$locale, true, 'published', false, ...(null === $ids ? [] : [$ids])], [Types::STRING, Types::BOOLEAN, Types::STRING, Types::BOOLEAN, ...(null === $ids ? [] : [ArrayParameterType::STRING])]) as $row) {
            $now = $this->clock->now();

            if (('post' === $row['type'] && (null === $row['published_at'] || new \DateTimeImmutable((string) $row['published_at'], new \DateTimeZone('UTC')) > $now)) || (null !== $row['visible_from'] && new \DateTimeImmutable((string) $row['visible_from'], new \DateTimeZone('UTC')) > $now) || (null !== $row['visible_until'] && new \DateTimeImmutable((string) $row['visible_until'], new \DateTimeZone('UTC')) <= $now)) {
                continue;
            }

            /** @var array{title: string} $fields */
            $fields = json_decode((string) $row['fields'], true, 16, \JSON_THROW_ON_ERROR);
            $targets[(string) $row['id']] = ['href' => '/' . $locale . ('' === $row['path'] ? '' : '/' . $row['path']), 'title' => ContentContacts::omit($fields['title'])];
        }

        return $targets;
    }
}
