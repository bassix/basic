<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Shared\Application\SiteLanguages;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Types\Types;

/** Restore requires each page to publish its placement again; deletion leaves no dangling snapshot references. */
final readonly class ContentSnapshotPlacements
{
    public function __construct(private Connection $db)
    {
    }
    public function remove(string $id, ?SiteLanguages $restore = null): void
    {
        // PostgreSQL JSON needs a text cast for LIKE; MariaDB and SQLite store JSON as text.
        $contents = $this->db->getDatabasePlatform() instanceof PostgreSQLPlatform ? 'CAST(contents AS TEXT)' : 'contents';

        $query = 'SELECT id,fields,contents FROM page_snapshot WHERE ' . $contents . ' LIKE ?';
        $parameters = ['%' . $id . '%'];
        $types = [Types::STRING];

        if ($restore instanceof SiteLanguages) {
            $query .= " AND kind = 'published'";

            if (7 > count($restore->enabled())) {
                $query .= ' AND locale IN (?)';
                $parameters[] = $restore->enabled();
                $types[] = ArrayParameterType::STRING;
            }
        }

        foreach ($this->db->iterateAssociative($query, $parameters, $types) as $row) {
            $placements = $this->placements((string) $row['contents']);
            $remaining = array_values(array_filter($placements, static fn (array $placement): bool => $placement['contentId'] !== $id));

            if ($remaining !== $placements) {
                if (!$restore instanceof SiteLanguages) {
                    // Permanent deletion compacts live positions too; keep the published order without a false edit.
                    $positions = [];

                    foreach ($remaining as &$placement) {
                        $zone = (string) $placement['zone'];
                        $placement['position'] = $positions[$zone] ?? 0;
                        $positions[$zone] = $placement['position'] + 1;
                    }
                    unset($placement);
                }
                $fields = json_decode((string) $row['fields'], true, 16, JSON_THROW_ON_ERROR);
                $this->db->update('page_snapshot', ['contents' => PublicationDrafts::json($remaining), 'digest' => hash('sha256', PublicationDrafts::json([$fields, $remaining]))], ['id' => $row['id']]);
            }
        }

        if (!$restore instanceof SiteLanguages) {
            $this->db->delete('page_public_content', ['content_id' => $id], [Types::STRING]);
        } else {
            $this->db->executeStatement('DELETE FROM page_public_content WHERE content_id = ? AND locale IN (?)', [$id, $restore->enabled()], [Types::STRING, ArrayParameterType::STRING]);
        }
    }

    /** @return list<array<string,mixed>> */
    private function placements(string $json): array
    {
        $decoded = json_decode($json, true, 16, JSON_THROW_ON_ERROR);

        if (!is_array($decoded) || !array_is_list($decoded)) {
            throw new \LogicException('Snapshot placements must be a list.');
        }
        $rows = [];

        foreach ($decoded as $row) {
            if (!is_array($row) || !is_string($row['contentId'] ?? null)) {
                throw new \LogicException('Snapshot placement must name a content.');
            }
            $rows[] = $row;
        }

        return $rows;
    }
}
