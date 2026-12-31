<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261201150100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Bind account mail metadata to its owner independently of changes to the sign-in address.';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
                $table->addColumn(Column::editor()
                    ->setUnquotedName('account_owner_id')
                    ->setTypeName(Types::STRING)
                    ->setLength(36)
                    ->setNotNull(false)
                    ->create());
            })->create());
        // SQL: only links prove ownership of historical mail; a reassigned address does not.
        $this->addSql('UPDATE mail_intent SET account_owner_id = '
            . '(SELECT user_id FROM invitation WHERE invitation.id = mail_intent.record_id) '
            . "WHERE occasion IN ('account-confirm', 'account-email-change', 'invitation')");
        $this->addSql('UPDATE mail_intent SET account_owner_id = '
            . '(SELECT user_id FROM password_reset_request WHERE password_reset_request.id = mail_intent.record_id) '
            . "WHERE occasion = 'password-reset'");
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('mail_intent', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('account_owner_id');
            })->create());
    }
}
