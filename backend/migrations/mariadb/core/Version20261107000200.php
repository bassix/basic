<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ForeignKeyConstraint;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the foreign key concerns the new column folder_id only, which stays empty for what the previous release writes.
final class Version20261107000200 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Media folders, root-safe sibling uniqueness, asset assignments and library sorting indexes (#765 A2).';
    }

    public function up(Schema $schema): void
    {
        // Foreign-key string columns must retain the existing asset ID's collation.
        $collation = $schema->getTable('media_asset')->getColumn('id')->getCollation();
        $folder = Table::editor()->setUnquotedName('media_folder')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->setCollation($collation)->create(),
            Column::editor()->setUnquotedName('parent_id')->setTypeName(Types::STRING)->setLength(36)->setCollation($collation)->setNotNull(false)->create(),
            Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(100)->create(),
            // Lowercase normalization defines equality, without accent-insensitive collation widening it.
            Column::editor()->setUnquotedName('name_lower')->setTypeName(Types::STRING)->setLength(300)->setCollation('utf8mb4_bin')->create(),
            Column::editor()->setUnquotedName('parent_scope')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->create(),
            Column::editor()->setUnquotedName('created_at')->setTypeName(Types::DATETIME_IMMUTABLE)->create(),
        )->setIndexes(
            Index::editor()->setUnquotedName('uniq_media_folder_sibling')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('parent_scope', 'name_lower')->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            // Explicit, so a server whose default collation differs cannot leak in (#1011; Version20261112090000 repairs existing ones).
            ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
            ->setForeignKeyConstraints(ForeignKeyConstraint::editor()->setUnquotedReferencingColumnNames('parent_id')->setUnquotedReferencedTableName('media_folder')->setUnquotedReferencedColumnNames('id')->create());
        $this->applySchema($schema, $schema->edit()->addTable($folder->create())
            ->modifyTableByUnquotedName('media_asset', static function (TableEditor $table) use ($collation): void {
                // Nullable assignments put all existing assets in root without inventing metadata.
                $table->addColumn(Column::editor()->setUnquotedName('folder_id')->setTypeName(Types::STRING)->setLength(36)->setCollation($collation)->setNotNull(false)->create());
                $table->addForeignKeyConstraint(ForeignKeyConstraint::editor()->setUnquotedReferencingColumnNames('folder_id')->setUnquotedReferencedTableName('media_folder')->setUnquotedReferencedColumnNames('id')->create());

                foreach (['uploaded_at', 'name_sort', 'original_bytes'] as $column) {
                    $table->addIndex(Index::editor()->setUnquotedName('idx_media_' . $column)->setUnquotedColumnNames($column)->create());
                }
            })->create());
        // DBAL rebuilds the SQLite asset table for its new foreign key, preserving rows and existing indexes.
    }

    public function down(Schema $schema): void
    {
        $asset = $schema->getTable('media_asset');
        $withoutAssignment = $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table) use ($asset): void {
            // At this version the only asset FK is its folder assignment.
            $table->setForeignKeyConstraints();

            foreach ($asset->getIndexes() as $index) {
                foreach ($index->getIndexedColumns() as $column) {
                    if ('folder_id' === $column->getColumnName()->toString()) {
                        $table->dropIndex($index->getObjectName());
                    }
                }
            }
            $table->dropColumnByUnquotedName('folder_id');

            foreach (['uploaded_at', 'name_sort', 'original_bytes'] as $column) {
                $table->dropIndexByUnquotedName('idx_media_' . $column);
            }
        })->create();
        $this->applySchema($schema, $withoutAssignment);
        $this->applySchema($withoutAssignment, $withoutAssignment->edit()->dropTableByUnquotedName('media_folder')->create());
    }
}
