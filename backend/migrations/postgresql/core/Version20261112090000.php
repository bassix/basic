<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261112090000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Pin utf8mb4_unicode_ci on MariaDB tables that inherited the server default collation (#1011); nothing to do on this engine.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('SELECT 1');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('SELECT 1');
    }
}
