<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261109160507 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Snapshot the verified SMTP transport fingerprint on new mail intents.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('transport_fingerprint')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('transport_fingerprint');
        })->create());
    }
}
