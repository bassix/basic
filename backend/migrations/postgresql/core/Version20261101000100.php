<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

// Harmless for the previous release: the row of settings exists before this migration, and the previous release only updates its own columns.
final class Version20261101000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'The account entry of the website header, on by default and on for existing installations (R-91-05).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // SQL: adds a column with a default, then drops the default: two steps in one version (SQLite: a table rebuild with data copy) that a single schema diff cannot express.
        $this->addSql('ALTER TABLE settings ADD account_header_link BOOLEAN NOT NULL DEFAULT TRUE');
        $this->addSql('ALTER TABLE settings ALTER COLUMN account_header_link DROP DEFAULT');
    }

    public function down(Schema $schema): void
    {
        // SQL: drops the column this version added; kept in SQL as the pair of the up() above, whose SQLite part is a table rebuild.
        $this->addSql('ALTER TABLE settings DROP account_header_link');
    }
}
