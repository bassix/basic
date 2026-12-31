<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\CustomerAccountRecords;
use Doctrine\DBAL\Connection;

/** Retained records, including trash, require disclosure even while the feature is off. */
final readonly class DoctrineCustomerAccountRecords implements CustomerAccountRecords
{
    public function __construct(private Connection $db, private EraseIdentityData $eraser)
    {
    }

    public function exists(): bool
    {
        return false !== $this->db->fetchOne("SELECT 1 FROM app_user WHERE CONCAT('', profiles) LIKE ? LIMIT 1", ['%"ROLE_CUSTOMER"%'], [\Doctrine\DBAL\ParameterType::STRING])
            || false !== $this->db->fetchOne('SELECT 1 FROM invitation WHERE entry = ? LIMIT 1', ['account'], [\Doctrine\DBAL\ParameterType::STRING]);
    }

    /** @return array<string, int> */
    public function counts(): array
    {
        return [
            'customers'   => (int) $this->db->fetchOne('SELECT COUNT(*) FROM app_user WHERE CONCAT(\'\', profiles) LIKE \'%"ROLE_CUSTOMER"%\''),
            'invitations' => (int) $this->db->fetchOne('SELECT COUNT(*) FROM invitation WHERE entry = \'account\''),
        ];
    }

    /** @return iterable<string, string> */
    public function targets(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM app_user WHERE CONCAT(\'\', profiles) LIKE \'%"ROLE_CUSTOMER"%\'') as $id) {
            yield 'customers' => (string) $id;
        }

        foreach ($this->db->iterateColumn('SELECT id FROM invitation WHERE entry = \'account\'') as $id) {
            yield 'invitations' => (string) $id;
        }
    }

    public function erase(string $type, string $key): bool
    {
        return $this->eraser->erase($type, $key);
    }
}
