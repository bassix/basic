<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261225053000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Customer sessions in a table of their own, a copy of app_session (plan 31, R-31-15 to R-31-17; #2508).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // SQL: customer_session is excluded from $schema by schema_filter, so the schema API could not create it.
        $this->addSql('CREATE TABLE customer_session (sess_id VARCHAR(128) NOT NULL, sess_data BYTEA NOT NULL, sess_lifetime INT NOT NULL, sess_time INT NOT NULL, PRIMARY KEY (sess_id))');
        $this->addSql('CREATE INDEX idx_customer_session_lifetime ON customer_session (sess_lifetime)');
    }

    public function down(Schema $schema): void
    {
        // SQL: customer_session is invisible to $schema (schema_filter), so the schema API could not find it to drop it.
        $this->addSql('DROP TABLE customer_session');
    }
}
