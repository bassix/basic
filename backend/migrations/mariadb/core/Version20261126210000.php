<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261126210000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Bind address tombstones to the content that was public, independently of its placement.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof AbstractMySQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('public_address', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('content_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('public_address', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('content_id');
        })->create());
    }
}
