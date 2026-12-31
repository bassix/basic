<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Receipt rows record model identities, including records removed from a later manifest. */
final readonly class V4SetRecords
{
    public const int ID_LENGTH = 36;

    public function __construct(private Connection $db, private string $model = 'v4')
    {
    }

    public function kind(DemoSet $set, string $kind): string
    {
        return $this->prefix($set) . $kind . '-';
    }

    public function key(DemoSet $set, string $kind, string $key): string
    {
        return $this->kind($set, $kind) . substr(hash('sha256', $key), 0, 8) . '-';
    }

    /** @return array<string, string> receipt prefix → UUID */
    public function read(DemoSet $set): array
    {
        $result = [];

        foreach ($this->db->fetchFirstColumn('SELECT id FROM fixture_load WHERE id LIKE ?', [$this->prefix($set) . '%'], [Types::STRING]) as $receipt) {
            $result[substr((string) $receipt, 0, -self::ID_LENGTH)] = substr((string) $receipt, -self::ID_LENGTH);
        }

        return $result;
    }

    /** @param array<string, string> $records */
    public function id(DemoSet $set, string $kind, string $key, array &$records): string
    {
        return $records[$this->key($set, $kind, $key)] ??= Uuid::v7()->toRfc4122();
    }

    /** @param array<string, string> $records */
    public function save(DemoSet $set, array $records): void
    {
        $this->db->transactional(function () use ($set, $records): void {
            $this->db->executeStatement('DELETE FROM fixture_load WHERE id LIKE ?', [$this->prefix($set) . '%'], [Types::STRING]);

            foreach ($records as $prefix => $id) {
                $this->db->insert('fixture_load', ['id' => $prefix . $id], ['id' => Types::STRING]);
            }
        });
    }

    /** Keep obsolete identities discoverable until pruning has completed, including after an interruption.
     * @param array<string, string> $records */
    public function stage(DemoSet $set, array $records): void
    {
        $this->save($set, $records + $this->read($set));
    }

    /** @param list<string> $ids */
    public function saveIds(DemoSet $set, array $ids): void
    {
        $records = [];

        foreach ($ids as $id) {
            $records[$this->key($set, 'i', $id)] = $id;
        }
        $this->save($set, $records);
    }

    /** Parse only keys returned by read() for this set. */
    public function receiptKind(DemoSet $set, string $key): string
    {
        return explode('-', substr($key, strlen($this->prefix($set))), 2)[0];
    }

    private function prefix(DemoSet $set): string
    {
        return $this->model . '-' . substr(hash('sha256', $set->receipt), 0, 12) . '-';
    }
}
