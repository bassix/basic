<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261126020000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add recoverable whole-content trash state without changing existing content (#1770).';
    }

    public function up(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('trashed')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
        });
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('trashed');
        });
        $this->applySchema($schema, $editor->create());
    }
}
