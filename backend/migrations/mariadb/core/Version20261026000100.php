<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\MariaDBPlatform;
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
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        // SQL: rate_limit_states is excluded from $schema by schema_filter, so the schema API could not create it.
        $this->addSql('CREATE TABLE rate_limit_states (id VARCHAR(40) NOT NULL, state LONGTEXT NOT NULL, expires_at INT UNSIGNED NOT NULL, INDEX idx_rate_limit_expires (expires_at), PRIMARY KEY (id)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ENGINE = InnoDB');
    }

    public function down(Schema $schema): void
    {
        // SQL: rate_limit_states is invisible to $schema (schema_filter), so the schema API could not find it to drop it.
        $this->addSql('DROP TABLE rate_limit_states');
    }
}
