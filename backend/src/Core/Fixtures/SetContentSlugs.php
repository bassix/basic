<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

/** Reserve foreign slugs while allowing the target to reuse or swap slugs owned by this set. */
final readonly class SetContentSlugs
{
    public function __construct(private Connection $db)
    {
    }

    public function validate(DemoSet $set): void
    {
        $owned = $this->owned($set);
        $query = 'SELECT post_id FROM blog_post_translation WHERE locale = ? AND slug = ? AND post_id NOT IN (?)'
            . ' UNION ALL SELECT n.content_id FROM content_snapshot n JOIN content_language_state s '
            . 'ON s.content_id = n.content_id AND s.locale = n.locale '
            . 'WHERE n.locale = ? AND n.slug = ? AND n.content_id NOT IN (?) '
            . "AND ((s.state = 'published' AND n.id = s.published_snapshot_id) "
            . "OR (s.state = 'scheduled' AND n.id IN (s.published_snapshot_id, s.draft_snapshot_id)))";
        $types = [Types::STRING, Types::STRING, ArrayParameterType::STRING, Types::STRING, Types::STRING, ArrayParameterType::STRING];

        foreach ($set->contents as $row) {
            foreach ($set->texts[$row['id']] as $locale => $text) {
                $params = [$locale, $text['slug'], $owned, $locale, $text['slug'], $owned];

                if (false !== $this->db->fetchOne($query, $params, $types)) {
                    throw new \RuntimeException('A demo slug is already in use by other content; nothing was changed.');
                }
            }
        }
    }

    /** Caller holds the content transaction; temporary slugs never escape for retained records. */
    public function prepare(DemoSet $set): void
    {
        $query = 'SELECT id,locale FROM blog_post_translation WHERE post_id IN (?)';
        $rows = $this->db->fetchAllAssociative($query, [$this->owned($set)], [ArrayParameterType::STRING]);

        foreach ($rows as $row) {
            $slug = 'set-staging-' . str_replace('-', '', (string) $row['id']);
            $candidate = $slug;
            $suffix = 0;
            $query = 'SELECT id FROM blog_post_translation WHERE locale = ? AND slug = ? AND id <> ?';

            while (false !== $this->db->fetchOne($query, [$row['locale'], $candidate, $row['id']], [Types::STRING, Types::STRING, Types::STRING])) {
                $candidate = $slug . '-' . ++$suffix;
            }
            $this->db->update('blog_post_translation', ['slug' => $candidate], ['id' => $row['id']], [
                'slug' => Types::STRING,
                'id'   => Types::STRING,
            ]);
        }
    }

    /** @param list<string> $kept */
    public function clearPreviousPublication(string $id, array $kept): void
    {
        foreach (['content_language_state', 'content_snapshot'] as $table) {
            if ([] === $kept) {
                $this->db->delete($table, ['content_id' => $id], ['content_id' => Types::STRING]);
            } else {
                $this->db->executeStatement(
                    "DELETE FROM $table WHERE content_id = ? AND locale NOT IN (?)",
                    [$id, $kept],
                    [Types::STRING, ArrayParameterType::STRING],
                );
            }
        }
    }

    /** @return list<string> */
    private function owned(DemoSet $set): array
    {
        $ownership = new V4SetRecords($this->db, 'v3');
        $records = $ownership->read($set);
        $prefix = $ownership->kind($set, 'c');
        $ids = array_values(array_filter($records, static fn (string $key): bool => str_starts_with($key, $prefix), ARRAY_FILTER_USE_KEY));

        foreach ($set->contents as $row) {
            $ids[] = $set->uuid('content', $row['id']);
        }

        return array_values(array_unique($ids));
    }
}
