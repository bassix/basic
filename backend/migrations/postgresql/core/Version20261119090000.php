<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

// Harmless for the previous release: the column gets longer, from 8 to 16 characters.
final class Version20261119090000 extends SchemaMigration
{
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('contact_activity', static function (TableEditor $table): void {
            $table->modifyColumnByUnquotedName('kind', static function (ColumnEditor $column): void { $column->setLength(16); });
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Assignment history must not be truncated; restore a backup.');
    }
}
