<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261120180000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Retain a known recipient name with private outbox metadata (#1592).';
    }

    public function up(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('recipient_name')->setTypeName(Types::STRING)->setLength(200)->setNotNull(false)->create());
        });
        $this->applySchema($schema, $editor->create());
    }

    public function down(Schema $schema): void
    {
        $editor = $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('recipient_name');
        });
        $this->applySchema($schema, $editor->create());
    }
}
