<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261113170000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Index for the slug reservation of published and scheduled snapshots (#1237); additive.';
    }

    public function up(Schema $schema): void
    {
        // SQL: the table is outside the ORM schema (schema_filter), so the schema editor has nothing to diff; one plain index on all three engines.
        $this->addSql('CREATE INDEX idx_content_snapshot_slug ON content_snapshot (locale, slug)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX idx_content_snapshot_slug ON content_snapshot');
    }
}
