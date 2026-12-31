<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261114140000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Evidence text of an imported consent record (newsletter package 3, #1248).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('newsletter_consent', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('evidence')->setTypeName(Types::STRING)->setLength(1000)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('newsletter_consent', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('evidence');
        })->create());
    }
}
