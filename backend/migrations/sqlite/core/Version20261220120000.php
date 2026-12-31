<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261220120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Keep Statistics off when disabled in Security and no module choice exists (#2432).';
    }

    public function up(Schema $schema): void
    {
        // SQL: only a saved opt-out needs a new module choice. Leave existing choices and defaults alone.
        $this->addSql(<<<'SQL'
            INSERT INTO module_state (module_id, active, updated_at)
            SELECT 'statistics', FALSE, CURRENT_TIMESTAMP
            FROM settings s
            LEFT JOIN module_state m ON m.module_id = 'statistics'
            WHERE s.id = 1 AND s.usage_enabled = FALSE AND m.module_id IS NULL
            SQL);
    }

    public function down(Schema $schema): void
    {
        // Keep the opt-out on rollback. It cannot be distinguished from an operator choice.
    }
}
