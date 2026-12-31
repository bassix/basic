<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

final class Version20261204023000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Restore mapped device-series uniqueness after a historical SQLite table rebuild (#2008).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof SQLitePlatform, 'This migration requires SQLite.');

        if ($schema->getTable('remember_device')->hasIndex('uniq_device_series')) {
            return;
        }

        // SQL: DBAL hides SQLite's table-level UNIQUE constraints; an existing series constraint already matches.
        foreach ($this->connection->fetchAllAssociative("PRAGMA index_list('remember_device')") as $index) {
            if (1 !== (int) $index['unique'] || 'u' !== $index['origin'] || !\is_string($index['name'])) {
                continue;
            }
            // SQL: check the whole key so an unrelated or composite constraint cannot conceal missing uniqueness.
            $columns = $this->connection->fetchAllAssociative('PRAGMA index_info(' . $this->connection->quote($index['name']) . ')');

            if (['series'] === array_column($columns, 'name')) {
                return;
            }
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
        $this->abortIf(!$this->platform instanceof SQLitePlatform, 'This migration requires SQLite.');

        // Keep device-series lookups unique, including when up() found an existing constraint.
    }
}
