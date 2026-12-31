<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactImportCursor;
use App\Core\Contact\Application\ContactImportCursors;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

final readonly class DoctrineContactImportCursors implements ContactImportCursors
{
    public function __construct(private Connection $connection)
    {
    }

    public function latest(): ?ContactImportCursor
    {
        $row = $this->connection->fetchAssociative('SELECT * FROM contact_import_cursor WHERE active = ? ORDER BY updated_at DESC, source_key LIMIT 1', [true], [ParameterType::BOOLEAN]);

        return false === $row ? null : $this->of($row);
    }

    public function get(string $sourceKey): ?ContactImportCursor
    {
        $row = $this->connection->fetchAssociative('SELECT * FROM contact_import_cursor WHERE source_key = ?', [$sourceKey]);

        return false === $row ? null : $this->of($row);
    }

    public function save(ContactImportCursor $cursor): void
    {
        $this->connection->executeStatement('UPDATE contact_import_cursor SET active = ?', [false], [ParameterType::BOOLEAN]);
        $data = [
            'pending'             => $cursor->pending,
            'history_pending'     => $cursor->historyPending,
            'history_failed'      => $cursor->historyFailed,
            'has_more'            => $cursor->hasMore,
            'history_uid'         => $cursor->historyUid,
            'history_end'         => $cursor->historyEnd,
            'active'              => true,
            'mailbox_unavailable' => $cursor->mailboxUnavailable,
            'uid_validity'        => $cursor->uidValidity,
            'last_uid'            => $cursor->lastUid,
            'imported_count'      => $cursor->importedCount,
            'unmatched_count'     => $cursor->unmatchedCount,
            'failure_count'       => $cursor->failureCount,
            'updated_at'          => $cursor->updatedAt->format('Y-m-d H:i:s'),
        ];

        if (!$this->get($cursor->sourceKey) instanceof ContactImportCursor) {
            $this->connection->insert('contact_import_cursor', ['source_key' => $cursor->sourceKey] + $data, ['history_failed' => ParameterType::BOOLEAN, 'has_more' => ParameterType::BOOLEAN, 'active' => ParameterType::BOOLEAN, 'mailbox_unavailable' => ParameterType::BOOLEAN]);

            return;
        }
        $this->connection->update('contact_import_cursor', $data, ['source_key' => $cursor->sourceKey], ['history_failed' => ParameterType::BOOLEAN, 'has_more' => ParameterType::BOOLEAN, 'active' => ParameterType::BOOLEAN, 'mailbox_unavailable' => ParameterType::BOOLEAN]);
    }

    public function checkpoint(string $key, ?string $marker, \DateTimeImmutable $at, bool $history = false): void
    {
        if (null !== $marker && !$this->get($key) instanceof ContactImportCursor) {
            $this->save(new ContactImportCursor($key, null, 0, 0, 0, 0, $at, pending: $history ? null : $marker, historyPending: $history ? $marker : null));

            return;
        }
        $column = $history ? 'history_pending' : 'pending';
        $this->connection->update('contact_import_cursor', [$column => $marker], ['source_key' => $key], [$column => null === $marker ? ParameterType::NULL : ParameterType::STRING, 'source_key' => ParameterType::STRING]);
    }

    public function recordFailure(string $key, \DateTimeImmutable $at, bool $history = false): void
    {
        if (!$this->get($key) instanceof ContactImportCursor) {
            $this->save(new ContactImportCursor($key, null, 0, 0, 0, 0, $at, true));

            return;
        }
        $column = $history ? 'history_failed' : 'mailbox_unavailable';
        $this->connection->update('contact_import_cursor', [$column => true], ['source_key' => $key], [$column => ParameterType::BOOLEAN]);
    }

    public function warnings(int $offset, string $sort = 'received', string $direction = 'desc'): array
    {
        $field = match ($sort) {
            'name'                              => 'LOWER(name)',
            DoctrineContactRequests::EMAIL_SORT => 'LOWER(email)',
            'subject'                           => "LOWER(COALESCE(NULLIF(TRIM(subject), ''), message))",
            default                             => 'created_at',
        };

        return $this->connection->createQueryBuilder()->select('id')->from('contact_request')
            ->where('reply_warning = :warning')->andWhere("status IN ('new', 'read', 'done')")->setParameter('warning', true, ParameterType::BOOLEAN)
            ->orderBy($field, 'asc' === $direction ? 'ASC' : 'DESC')->addOrderBy('id')->setFirstResult($offset)->setMaxResults(50)->executeQuery()->fetchFirstColumn();
    }

    public function totals(): array
    {
        $row = $this->connection->fetchAssociative("SELECT SUM(imported_count) AS imported, (SELECT COUNT(*) FROM contact_request WHERE reply_warning = ? AND status IN ('new', 'read', 'done')) AS unmatched, SUM(failure_count) AS failed FROM contact_import_cursor", [true], [ParameterType::BOOLEAN]);

        return ['imported' => (int) ($row['imported'] ?? 0), 'unmatched' => (int) ($row['unmatched'] ?? 0), 'failed' => (int) ($row['failed'] ?? 0)];
    }

    /** @param array<string, mixed> $row */
    private function of(array $row): ContactImportCursor
    {
        return new ContactImportCursor((string) $row['source_key'], null === $row['uid_validity'] ? null : (int) $row['uid_validity'], (int) $row['last_uid'], (int) $row['imported_count'], (int) $row['unmatched_count'], (int) $row['failure_count'], new \DateTimeImmutable((string) $row['updated_at'], new \DateTimeZone('UTC')), (bool) $row['mailbox_unavailable'], (int) $row['history_uid'], (int) $row['history_end'], (bool) $row['has_more'], $row['pending'], (bool) $row['history_failed'], $row['history_pending']);
    }
}
