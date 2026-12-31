<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261111120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Optional home page: the Page that /<language> shows instead of the starter start page (#985).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('home_page_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('home_page_id');
        })->create());
    }
}
