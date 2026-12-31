<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * contact_attachment (#1027) was created through the schema editor, which ignored the default table options, so on a server
 * defaulting to utf8mb4_uca1400_ai_ci it carries that collation (#1107). Forward repair, as for #1011. Safe on a table that
 * is already correct. Unaffected by foreign keys: the table has none, and its columns are plain strings, integers and a date.
 */
final class Version20261113120000 extends AbstractMigration
{
    private const COLLATION = 'utf8mb4_unicode_ci';

    public function getDescription(): string
    {
        return 'Pin utf8mb4_unicode_ci on contact_attachment, created without the default table options (#1107).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\MariaDBPlatform, 'MariaDB only.');

        // CONVERT TO re-encodes the text columns and sets the table default; it is a no-op in effect when the table is already correct.
        $this->addSql('ALTER TABLE contact_attachment CONVERT TO CHARACTER SET utf8mb4 COLLATE ' . self::COLLATION);
    }

    public function down(Schema $schema): void
    {
        // The previous collation was the accidental server default, not a state to return to: nothing to undo.
    }
}
