<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261125033000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add an optional subscriber name without changing existing rows (#1705).';
    }

    public function up(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('newsletter_subscriber', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(120)->setNotNull(false)->create());
        });
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('newsletter_subscriber', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('name');
        });
        $this->applySchema($schema, $editor->create());
    }
}
