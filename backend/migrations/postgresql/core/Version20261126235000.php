<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261126235000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Preserve the prior status of trashed contact requests; existing requests remain unchanged.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('prior_status')->setTypeName(Types::STRING)->setLength(8)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->abortIf((int) $this->connection->fetchOne("SELECT COUNT(*) FROM contact_request WHERE status = 'trash'") > 0, 'Restore or permanently delete trashed requests before rolling back.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('contact_request', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('prior_status');
        })->create());
    }
}
