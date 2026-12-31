<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261026000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Create the rate limiter state table (contact reveal budgets and single-use tokens).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // SQL: rate_limit_states is excluded from $schema by schema_filter, so the schema API could not create it.
        $this->addSql('CREATE TABLE rate_limit_states (id VARCHAR(40) NOT NULL, state TEXT NOT NULL, expires_at BIGINT NOT NULL, PRIMARY KEY (id))');
        $this->addSql('CREATE INDEX idx_rate_limit_expires ON rate_limit_states (expires_at)');
    }

    public function down(Schema $schema): void
    {
        // SQL: rate_limit_states is invisible to $schema (schema_filter), so the schema API could not find it to drop it.
        $this->addSql('DROP TABLE rate_limit_states');
    }
}
