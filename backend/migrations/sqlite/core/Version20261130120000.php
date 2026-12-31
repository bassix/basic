<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261130120000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Keep a newsletter subscriber’s prior status in the reversible trash (#1927).';
    }

    public function up(Schema $schema): void
    {
        $schema = $schema->hasTable('newsletter_subscriber') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('newsletter_subscriber'))->create();
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('newsletter_subscriber', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('restoration_status')->setTypeName(Types::STRING)->setLength(12)->setNotNull(false)->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $schema = $schema->hasTable('newsletter_subscriber') ? $schema : $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('newsletter_subscriber'))->create();
        // SQL: restore the saved status before dropping the reversible-trash metadata.
        $this->addSql("UPDATE newsletter_subscriber SET status = restoration_status WHERE status = 'trash' AND restoration_status IS NOT NULL");
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('newsletter_subscriber', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('restoration_status');
        })->create());
    }
}
