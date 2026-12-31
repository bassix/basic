<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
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
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // SQL: app_session is excluded from $schema by schema_filter, so the schema API could not create it.
        $this->addSql('CREATE TABLE app_session (sess_id VARCHAR(128) NOT NULL, sess_data BYTEA NOT NULL, sess_lifetime INT NOT NULL, sess_time INT NOT NULL, PRIMARY KEY (sess_id))');
        $this->addSql('CREATE INDEX idx_app_session_lifetime ON app_session (sess_lifetime)');
    }

    public function down(Schema $schema): void
    {
        // SQL: app_session is invisible to $schema (schema_filter), so the schema API could not find it to drop it.
        $this->addSql('DROP TABLE app_session');
    }
}
