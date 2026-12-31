<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

// Harmless for the previous release. No customer data or sign-in credentials change.
final class Version20261226144500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Narrow the Identity side of the customer directory by language before checking profiles.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->addIndex(Index::editor()->setUnquotedName('idx_user_locale_state')->setUnquotedColumnNames('locale', 'status', 'id')->create());
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('app_user', static function (TableEditor $table): void {
            $table->dropIndexByUnquotedName('idx_user_locale_state');
        })->create());
    }
}
