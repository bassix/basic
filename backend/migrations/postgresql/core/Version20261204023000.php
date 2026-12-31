<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

// Harmless for the previous release: the previous release expects this index as well; it is only put back where an older rebuild lost it.
final class Version20261204023000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Restore mapped device-series uniqueness after a historical SQLite table rebuild (#2008).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'This migration requires PostgreSQL.');

        if ($schema->getTable('remember_device')->hasIndex('uniq_device_series')) {
            return;
        }

        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('remember_device', static function (TableEditor $table): void {
                $table->addIndex(Index::editor()
                    ->setUnquotedName('uniq_device_series')
                    ->setUnquotedColumnNames('series')
                    ->setType(IndexType::UNIQUE)
                    ->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'This migration requires PostgreSQL.');

        // Keep device-series lookups unique, including when up() found an existing constraint.
    }
}
