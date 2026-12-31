<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\ModuleMailRecords;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;

final readonly class DoctrineModuleMailRecords implements ModuleMailRecords
{
    private const string ELIGIBLE = " FROM mail_intent WHERE occasion IN (?) AND address NOT LIKE 'anonymized:%'";

    public function __construct(private Connection $db, private Transaction $transaction, private ForgetMailRecords $records)
    {
    }

    public function exists(array $kinds): bool
    {
        return false !== $this->db->fetchOne('SELECT 1 FROM mail_intent WHERE occasion IN (?) LIMIT 1', [$kinds], [ArrayParameterType::STRING]);
    }

    public function count(array $kinds): int
    {
        return (int) $this->db->fetchOne('SELECT COUNT(*)' . self::ELIGIBLE, [$kinds], [ArrayParameterType::STRING]);
    }

    public function targets(array $kinds): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id' . self::ELIGIBLE, [$kinds], [ArrayParameterType::STRING]) as $id) {
            yield (string) $id;
        }
    }

    public function forget(array $kinds, string $intentId): void
    {
        $this->transaction->runWriting(function () use ($kinds, $intentId): void {
            $row = $this->db->fetchAssociative(
                'SELECT occasion, record_id' . self::ELIGIBLE . ' AND id = ?',
                [$kinds, $intentId],
                [ArrayParameterType::STRING, ParameterType::STRING],
            );

            if (false !== $row) {
                $this->records->forget((string) $row['occasion'], [(string) $row['record_id']]);
            }
        });
    }
}
