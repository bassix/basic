<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261025000200 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Create the single-row operator and site settings tables.';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof MariaDBPlatform, 'Wrong database platform.');
        $this->applySchema($schema, $schema->edit()
            ->addTable(
                Table::editor()
                    ->setUnquotedName('operators')
                    ->setColumns(
                        Column::editor()->setUnquotedName('id')->setTypeName(Types::SMALLINT)->create(),
                        Column::editor()->setUnquotedName('legal_name')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('trade_name')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('legal_form')->setTypeName(Types::STRING)->setLength(32)->create(),
                        Column::editor()->setUnquotedName('offering')->setTypeName(Types::STRING)->setLength(16)->create(),
                        Column::editor()->setUnquotedName('owner')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('representatives')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('contact_person')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('responsible_person')->setTypeName(Types::JSON)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('street')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('house_number')->setTypeName(Types::STRING)->setLength(32)->create(),
                        Column::editor()->setUnquotedName('address_suffix')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('postal_code')->setTypeName(Types::STRING)->setLength(32)->create(),
                        Column::editor()->setUnquotedName('city')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('region')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('country_code')->setTypeName(Types::STRING)->setLength(2)->create(),
                        Column::editor()->setUnquotedName('public_email')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('public_phone')->setTypeName(Types::STRING)->setLength(64)->create(),
                        Column::editor()->setUnquotedName('mobile')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('whatsapp')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('fax')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('contact_recipients')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('system_recipients')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('moderation_recipients')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('from_address')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('bounce_address')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('public_reply_address')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('register_court')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('register_number')->setTypeName(Types::STRING)->setLength(64)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('vat_id')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('economic_id')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('supervisory_authority')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('professional_info')->setTypeName(Types::TEXT)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('dpo_name')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('dpo_email')->setTypeName(Types::STRING)->setLength(255)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('responsible_address')->setTypeName(Types::TEXT)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('hosting_provider')->setTypeName(Types::STRING)->setLength(255)->create(),
                        Column::editor()->setUnquotedName('hosting_country')->setTypeName(Types::STRING)->setLength(2)->create(),
                    )
                    ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                    ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                    ->create(),
            )
            ->addTable(
                Table::editor()
                    ->setUnquotedName('settings')
                    ->setColumns(
                        Column::editor()->setUnquotedName('id')->setTypeName(Types::SMALLINT)->create(),
                        Column::editor()->setUnquotedName('site_name')->setTypeName(Types::STRING)->setLength(100)->create(),
                        Column::editor()->setUnquotedName('default_locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                        Column::editor()->setUnquotedName('locales')->setTypeName(Types::JSON)->create(),
                        Column::editor()->setUnquotedName('timezone')->setTypeName(Types::STRING)->setLength(64)->create(),
                        Column::editor()->setUnquotedName('theme_primary')->setTypeName(Types::STRING)->setLength(7)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('theme_secondary')->setTypeName(Types::STRING)->setLength(7)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('theme_tertiary')->setTypeName(Types::STRING)->setLength(7)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('font_preset')->setTypeName(Types::STRING)->setLength(32)->setNotNull(false)->create(),
                        Column::editor()->setUnquotedName('legal_terms')->setTypeName(Types::BOOLEAN)->create(),
                        Column::editor()->setUnquotedName('legal_show_template_notice')->setTypeName(Types::BOOLEAN)->create(),
                        Column::editor()->setUnquotedName('legal_retention_days')->setTypeName(Types::INTEGER)->create(),
                    )
                    ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
                    ->setOptions(['charset' => 'utf8mb4', 'collation' => 'utf8mb4_unicode_ci', 'engine' => 'InnoDB'])
                    ->create(),
            )
            ->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('operators')->dropTableByUnquotedName('settings')->create());
    }
}
