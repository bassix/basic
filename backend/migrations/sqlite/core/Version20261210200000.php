<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261210200000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add a nullable default share image key (#2139).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('default_share_image')->setTypeName(Types::STRING)->setLength(100)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('default_share_image');
        })->create());
    }
}
