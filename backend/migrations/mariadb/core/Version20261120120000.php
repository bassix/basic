<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the unique index covers the new column upload_operation only, which stays empty for what the previous release writes.
final class Version20261120120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Index original hashes non-uniquely and bind upload replay to one asset (#1582).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            $table
                ->addColumn(Column::editor()->setUnquotedName('upload_operation')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create())
                ->addIndex(Index::editor()->setUnquotedName('idx_media_hash')->setUnquotedColumnNames('hash')->create())
                ->addIndex(Index::editor()->setUnquotedName('uniq_media_upload_operation')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('upload_operation')->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Upload replay protection must be retained; repair forward.');
    }
}
