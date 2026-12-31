<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261223170000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'The Statistics row written by Version20261119000100 is no switch of the operator (#2615).';
    }

    public function up(Schema $schema): void
    {
        // That migration gave a website that was already counting an active row with the time of the upgrade. The usage
        // statistics read the time as the end of a pause, so it moves before every record. The record of the executed
        // migrations holds the start of the run in whole seconds and its duration in milliseconds. Only a row from within
        // that run is certainly not a switch of the operator; every other row, and every row without the record, stays.
        $run = $this->connection->fetchAssociative('SELECT executed_at, execution_time FROM doctrine_migration_versions WHERE version = ?', [Version20261119000100::class]);

        if (false === $run || !\is_string($run['executed_at']) || !is_numeric($run['execution_time'])) {
            return;
        }
        $start = new \DateTimeImmutable($run['executed_at']);
        $end = $start->modify(\sprintf('+%d seconds', (int) ceil((float) $run['execution_time'] / 1000)));
        // SQL: only the row of the migration, with a second of tolerance because both times are rounded.
        $this->addSql("UPDATE module_state SET updated_at = '1970-01-01 00:00:00' WHERE module_id = 'statistics' AND active = TRUE AND updated_at >= ? AND updated_at <= ?", [$start->modify('-1 second')->format('Y-m-d H:i:s'), $end->modify('+1 second')->format('Y-m-d H:i:s')]);
    }

    public function down(Schema $schema): void
    {
        // The time of the upgrade had no reader before.
    }
}
