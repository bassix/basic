<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261109153047 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Pin new mail intents to the verified SMTP account snapshot.';
    }
    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof SQLitePlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('mail_account', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()->setUnquotedName('smtp_activated')->setTypeName(Types::BOOLEAN)->setDefaultValue(false)->create());
                $table->addColumn(Column::editor()->setUnquotedName('smtp_verified_fingerprint')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create());
            })
            ->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()->setUnquotedName('transport_account_id')->setTypeName(Types::STRING)->setLength(16)->setNotNull(false)->create());
                $table->addColumn(Column::editor()->setUnquotedName('transport_account_version')->setTypeName(Types::INTEGER)->setNotNull(false)->create());
            })->create());
    }
    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('transport_account_version');
                $table->dropColumnByUnquotedName('transport_account_id');
            })
            ->modifyTableByUnquotedName('mail_account', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('smtp_verified_fingerprint');
                $table->dropColumnByUnquotedName('smtp_activated');
            })->create());
    }
}
