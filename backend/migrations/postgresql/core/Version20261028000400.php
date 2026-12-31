<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261028000400 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Mail intents: when the intent was charged to the hourly mail budget, once per intent (R-95-18).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('budgeted_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('budgeted_at');
        })->create());
    }
}
