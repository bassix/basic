<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261113150000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Widen contact_attachment.mime to 255 for Office MIME types of 65 and 71 characters (#1187). Nothing to do on this engine: SQLite does not enforce VARCHAR length.';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('SELECT 1');
    }

    public function down(Schema $schema): void
    {
        // Narrowing could truncate or reject stored Office MIME types: forward-only.
    }
}
