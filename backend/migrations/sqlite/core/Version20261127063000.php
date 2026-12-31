<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261127063000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add recoverable taxonomy trash state while retaining term assignments (#1820).';
    }

    public function up(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('blog_term', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('trashed')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
        });
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        // SQL: dropping lifecycle state while it hides terms would make them public again.
        $this->abortIf(0 < (int) $this->connection->fetchOne('SELECT COUNT(*) FROM blog_term WHERE trashed = ?', [true], [Types::BOOLEAN]), 'Restore or permanently delete trashed terms before removing taxonomy trash state.');
        $editor = $schema->edit()->modifyTableByUnquotedName('blog_term', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('trashed');
        });
        $this->applySchema($schema, $editor->create());
    }
}
