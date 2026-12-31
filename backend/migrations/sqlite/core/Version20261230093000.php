<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261230093000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Record the last explicit newsletter recovery decision (#2978).';
    }
    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_newsletter_hold', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('release_since')->setTypeName(Types::STRING)->setLength(10)->setNotNull(false)->create());
            $table->addColumn(Column::editor()->setUnquotedName('release_reason')->setTypeName(Types::STRING)->setLength(500)->setNotNull(false)->create());
        })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('mail_newsletter_hold', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('release_reason');
            $table->dropColumnByUnquotedName('release_since');
        })->create());
    }
}
