<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261029000200 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Staff sessions for PdoSessionHandler, shared by every PHP instance (R-32-30, R-95-30).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        // SQL: app_session is excluded from $schema by schema_filter, so the schema API could not create it.
        $this->addSql('CREATE TABLE app_session (sess_id VARBINARY(128) NOT NULL, sess_data BLOB NOT NULL, sess_lifetime INT UNSIGNED NOT NULL, sess_time INT UNSIGNED NOT NULL, INDEX idx_app_session_lifetime (sess_lifetime), PRIMARY KEY (sess_id)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        // SQL: app_session is invisible to $schema (schema_filter), so the schema API could not find it to drop it.
        $this->addSql('DROP TABLE app_session');
    }
}
