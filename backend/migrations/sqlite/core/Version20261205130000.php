<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

/** Adds optional working text; already published snapshots retain their existing fields. */
final class Version20261205130000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Optional per-language page eyebrow for content model v4.';
    }

    public function up(Schema $schema): void
    {
        $schema = $schema->hasTable('page_translation')
            ? $schema
            : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('page_translation'))->create();
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('page_translation', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('eyebrow')
                    ->setTypeName(Types::STRING)
                    ->setLength(200)
                    ->setDefaultValue('')
                    ->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $schema = $schema->hasTable('page_translation')
            ? $schema
            : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('page_translation'))->create();
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('page_translation', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('eyebrow');
            })->create());
    }
}
