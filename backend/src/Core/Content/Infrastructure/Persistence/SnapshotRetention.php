<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\StructureEntries;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;

final readonly class SnapshotRetention
{
    private const int BATCH = 100;
    private const int KEEP = 10;

    public function __construct(
        private Connection $db,
        private Clock $clock,
        private ContentModel $model,
        private StructureEntries $structure,
        private Transaction $transaction,
    ) {
    }

    /** Publication owns the route lease and has already installed both new pointers.
     * @param list<string> $contents */
    public function prune(string $page, string $locale, array $contents): void
    {
        $this->trim('page', $page, $locale);

        foreach ($contents as $id) {
            $this->trim('content', $id, $locale);
        }
    }

    /** The caller has cleared public placements for the discarded language under the route lease.
     * @param list<string> $contents */
    public static function release(Connection $db, array $contents, string $locale, string $state): void
    {
        if ([] === $contents) {
            return;
        }

        // A translation without a state row is a draft. The live layout can differ from the working one.
        $db->executeStatement(
            "UPDATE content_language_state SET state = ?, draft_snapshot_id = NULL,
            published_snapshot_id = NULL, published_at = NULL, publish_at = NULL, version = version + 1
            WHERE locale = ? AND content_id IN (?) AND state NOT IN ('absent','not_planned')
            AND NOT EXISTS (SELECT 1 FROM page_public_content live
                WHERE live.content_id = content_language_state.content_id AND live.locale = content_language_state.locale)
            AND NOT EXISTS (SELECT 1 FROM page_content pc
                JOIN page_translation t ON t.page_id = pc.page_id
                LEFT JOIN page_language_state l ON l.page_id = pc.page_id AND l.locale = t.locale
                WHERE pc.content_id = content_language_state.content_id AND t.locale = content_language_state.locale
                AND (l.state IS NULL OR l.state IN ('draft','scheduled','published')))",
            [$state, $locale, $contents],
            [Types::STRING, Types::STRING, ArrayParameterType::STRING]
        );
    }

    public function purgeDiscarded(): void
    {
        if ('v4' !== $this->model->value) {
            return;
        }

        $cutoff = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))->modify('-30 days');

        foreach (['page', 'content'] as $kind) {
            // Recheck under the lease in case a draft was restored after the initial probe.
            $sql = "SELECT s.id FROM {$kind}_snapshot s JOIN {$kind} o ON o.id = s.{$kind}_id
                JOIN {$kind}_language_state l ON l.{$kind}_id = o.id AND l.locale = s.locale
                WHERE o.trashed = FALSE AND l.state IN ('absent','not_planned') AND l.publish_at IS NULL
                AND s.created_at < ? AND " . $this->unreferenced($kind);

            if (false === $this->db->fetchOne($sql . ' LIMIT 1', [$cutoff], [Types::DATETIME_IMMUTABLE])) {
                continue;
            }

            $this->structure->withRouteScope(fn () => $this->transaction->runWriting(function () use ($kind, $cutoff, $sql): void {
                $ids = $this->db->fetchFirstColumn($sql . ' ORDER BY s.created_at,s.id LIMIT ' . self::BATCH, [$cutoff], [Types::DATETIME_IMMUTABLE]);
                $this->remove($kind, $ids);
            }));
        }
    }

    private function trim(string $kind, string $owner, string $locale): void
    {
        $parameters = [$owner, $locale];
        $types = [Types::STRING, Types::STRING];
        $scope = " FROM {$kind}_snapshot s WHERE s.{$kind}_id = ? AND s.locale = ?";

        if (false === $this->db->fetchOne('SELECT 1' . $scope . ' LIMIT 1 OFFSET ' . self::KEEP, $parameters, $types)) {
            return;
        }

        // Protected rows count towards the limit. Keep them all even when more than ten are pinned.
        $free = $this->unreferenced($kind);
        $sql = "SELECT s.id, CASE WHEN $free THEN 1 ELSE 0 END AS removable" . $scope
            . ' ORDER BY removable,s.created_at DESC,s.id DESC LIMIT ' . self::BATCH . ' OFFSET ';
        $offset = self::KEEP;

        do {
            $rows = $this->db->fetchAllAssociative($sql . $offset, $parameters, $types);
            $ids = array_column(array_filter($rows, static fn (array $row): bool => 1 === (int) $row['removable']), 'id');
            $this->remove($kind, $ids);
            $offset += count($rows) - count($ids);
        } while (self::BATCH === count($rows));
    }

    private function unreferenced(string $kind): string
    {
        return "NOT EXISTS (SELECT 1 FROM {$kind}_language_state ref
            WHERE ref.draft_snapshot_id = s.id OR ref.published_snapshot_id = s.id)";
    }

    /** @param list<mixed> $ids */
    private function remove(string $kind, array $ids): void
    {
        if ([] !== $ids) {
            $this->db->executeStatement("DELETE FROM {$kind}_snapshot WHERE id IN (?)", [$ids], [ArrayParameterType::STRING]);
        }
    }
}
