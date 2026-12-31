<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261111010000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Group address setting and Listing sub-listing option; no legacy backfill (#934).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('navigation_entry', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('address')->setTypeName(Types::JSON)->setNotNull(false)->create());
        })->modifyTableByUnquotedName('managed_page', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('include_sub_listings')->setTypeName(Types::BOOLEAN)->setDefaultValue(true)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('navigation_entry', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('address');
        })->modifyTableByUnquotedName('managed_page', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('include_sub_listings');
        })->create());
    }
}
