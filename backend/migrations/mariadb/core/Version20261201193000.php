<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201193000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Version account writes independently of session security versions.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('version')
                    ->setTypeName(Types::INTEGER)
                    ->setDefaultValue(1)
                    ->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('version');
            })->create());
    }
}
