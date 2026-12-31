<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201190000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Optional cookie notice with versioned copy; no visitor records.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('cookie_notice_enabled')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
                $table->addColumn(Column::editor()
                    ->setUnquotedName('cookie_notice_version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create());
                $table->addColumn(Column::editor()
                    ->setUnquotedName('cookie_notice_texts')->setTypeName(Types::JSON)->setDefaultValue('{}')->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('cookie_notice_enabled');
                $table->dropColumnByUnquotedName('cookie_notice_version');
                $table->dropColumnByUnquotedName('cookie_notice_texts');
            })->create());
    }
}
