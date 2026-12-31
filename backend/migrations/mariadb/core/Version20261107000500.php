<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261107000500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Optimistic version for blog post replacements (#758).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof AbstractMySQLPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('version')->setTypeName(Types::INTEGER)->setDefaultValue(1)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('version');
        })->create());
    }
}
