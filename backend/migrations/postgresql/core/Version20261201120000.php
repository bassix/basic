<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Persist the usage counting policy in Security settings (#1367).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                foreach (['usage_enabled', 'usage_respect_signals'] as $name) {
                    $table->addColumn(Column::editor()->setUnquotedName($name)->setTypeName(Types::BOOLEAN)->setNotNull(false)->create());
                }
                $table->addColumn(Column::editor()
                    ->setUnquotedName('usage_retention_days')
                    ->setTypeName(Types::INTEGER)
                    ->setNotNull(false)
                    ->create());
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('settings', static function (TableEditor $table): void {
                foreach (['usage_enabled', 'usage_respect_signals', 'usage_retention_days'] as $name) {
                    $table->dropColumnByUnquotedName($name);
                }
            })->create());
    }
}
