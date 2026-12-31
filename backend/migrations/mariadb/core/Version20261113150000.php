<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

// Harmless for the previous release: the column gets longer, up to 255 characters.
final class Version20261113150000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Widen contact_attachment.mime to 255 for Office MIME types of 65 and 71 characters (#1187).';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE contact_attachment MODIFY mime VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL');
    }

    public function down(Schema $schema): void
    {
        // Narrowing could truncate or reject stored Office MIME types: forward-only.
    }
}
