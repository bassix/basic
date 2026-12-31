<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261101000100 extends AbstractMigration
{
    private const string OLD_COLUMNS = 'id, site_name, default_locale, locales, timezone, theme_primary, theme_secondary, theme_tertiary, font_preset, legal_terms, legal_show_template_notice, legal_retention_days, contact_confirmation, contact_notify_operator, contact_retention_days, antispam_challenge, antispam_spam_words, budget_intake_per_hour, budget_queue_max, budget_mails_per_hour';

    private const string OLD_DEFINITION = 'id SMALLINT NOT NULL, site_name VARCHAR(100) NOT NULL, default_locale VARCHAR(5) NOT NULL, locales CLOB NOT NULL, timezone VARCHAR(64) NOT NULL, theme_primary VARCHAR(7) DEFAULT NULL, theme_secondary VARCHAR(7) DEFAULT NULL, theme_tertiary VARCHAR(7) DEFAULT NULL, font_preset VARCHAR(32) DEFAULT NULL, legal_terms BOOLEAN NOT NULL, legal_show_template_notice BOOLEAN NOT NULL, legal_retention_days INTEGER NOT NULL, contact_confirmation BOOLEAN NOT NULL, contact_notify_operator BOOLEAN NOT NULL, contact_retention_days INTEGER NOT NULL, antispam_challenge VARCHAR(16) NOT NULL, antispam_spam_words CLOB NOT NULL, budget_intake_per_hour INTEGER NOT NULL, budget_queue_max INTEGER NOT NULL, budget_mails_per_hour INTEGER NOT NULL';

    public function getDescription(): string
    {
        return 'The account entry of the website header, on by default and on for existing installations (R-91-05).';
    }

    /** SQLite rebuilds the table: the new column carries no DEFAULT clause, like the mapping, and the existing row gets the entry switched on. */
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof SQLitePlatform, 'Wrong database platform.');
        // SQL: adds a column with a default, then drops the default: two steps in one version (SQLite: a table rebuild with data copy) that a single schema diff cannot express.
        $this->addSql('CREATE TABLE __temp__settings (' . self::OLD_DEFINITION . ', account_header_link BOOLEAN NOT NULL, PRIMARY KEY (id))');
        $this->addSql('INSERT INTO __temp__settings SELECT ' . self::OLD_COLUMNS . ', 1 FROM settings');
        $this->addSql('DROP TABLE settings');
        $this->addSql('ALTER TABLE __temp__settings RENAME TO settings');
    }

    public function down(Schema $schema): void
    {
        // SQL: drops the column this version added; kept in SQL as the pair of the up() above, whose SQLite part is a table rebuild.
        $this->addSql('CREATE TABLE __temp__settings (' . self::OLD_DEFINITION . ', PRIMARY KEY (id))');
        $this->addSql('INSERT INTO __temp__settings SELECT ' . self::OLD_COLUMNS . ' FROM settings');
        $this->addSql('DROP TABLE settings');
        $this->addSql('ALTER TABLE __temp__settings RENAME TO settings');
    }
}
