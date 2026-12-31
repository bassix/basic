<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261130230000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Restart spam contact trash eligibility after a staff restore (#1928).';
    }

    public function up(Schema $schema): void
    {
        $schema = $schema->hasTable('contact_request')
            ? $schema
            : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('contact_request'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('restored_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $schema = $schema->hasTable('contact_request')
            ? $schema
            : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('contact_request'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('restored_at');
        })->create());
    }
}
