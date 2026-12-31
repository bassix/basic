<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

// Harmless for the previous release: the row of settings exists before this migration, and the previous release only updates its own columns.
final class Version20261028000200 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Contact switches and anti-spam settings with the global budgets 50 / 250 / 25 (R-95-18, R-95-19).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // SQL: adds columns with a default, then drops the default: two steps in one version (SQLite: a table rebuild with data copy) that a single schema diff cannot express.
        $this->addSql("ALTER TABLE settings ADD contact_confirmation BOOLEAN NOT NULL DEFAULT FALSE, ADD contact_notify_operator BOOLEAN NOT NULL DEFAULT TRUE, ADD contact_retention_days INT NOT NULL DEFAULT 365, ADD antispam_challenge VARCHAR(16) NOT NULL DEFAULT 'off', ADD antispam_spam_words JSON NOT NULL DEFAULT '[]', ADD budget_intake_per_hour INT NOT NULL DEFAULT 50, ADD budget_queue_max INT NOT NULL DEFAULT 250, ADD budget_mails_per_hour INT NOT NULL DEFAULT 25");
        $this->addSql('ALTER TABLE settings ALTER COLUMN contact_confirmation DROP DEFAULT, ALTER COLUMN contact_notify_operator DROP DEFAULT, ALTER COLUMN contact_retention_days DROP DEFAULT, ALTER COLUMN antispam_challenge DROP DEFAULT, ALTER COLUMN antispam_spam_words DROP DEFAULT, ALTER COLUMN budget_intake_per_hour DROP DEFAULT, ALTER COLUMN budget_queue_max DROP DEFAULT, ALTER COLUMN budget_mails_per_hour DROP DEFAULT');
    }

    public function down(Schema $schema): void
    {
        // SQL: drops the columns this version added; kept in SQL as the pair of the up() above, whose SQLite part is a table rebuild.
        $this->addSql('ALTER TABLE settings DROP contact_confirmation, DROP contact_notify_operator, DROP contact_retention_days, DROP antispam_challenge, DROP antispam_spam_words, DROP budget_intake_per_hour, DROP budget_queue_max, DROP budget_mails_per_hour');
    }
}
