<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261127070000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Allow the previous hashed device validator for the bounded concurrent-restore window.';
    }
    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('remember_device', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('previous_validator_hash')->setTypeName(Types::STRING)->setLength(129)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('remember_device', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('previous_validator_hash');
        })->create());
    }
}
