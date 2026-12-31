<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261202220000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'SQLite MIME declaration parity (#2008); MariaDB already has VARCHAR(255) since Version20261113150000.';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof MariaDBPlatform, 'This migration requires MariaDB.');
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof MariaDBPlatform, 'This migration requires MariaDB.');

        // Keep the MIME declaration established by Version20261113150000.
    }
}
