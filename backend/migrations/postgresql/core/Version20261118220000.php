<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261118220000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Optional visibility periods for content items and blocks (#1364).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof PostgreSQLPlatform, 'Wrong database platform.');
        // content_block is DBAL-owned and excluded from the ORM schema filter.
        $from = $schema->edit()->addTable($this->sm->introspectTableByUnquotedName('content_block'))->create();
        $to = $from->edit();

        foreach (['blog_post', 'content_block'] as $name) {
            $to->modifyTableByUnquotedName($name, static function (TableEditor $table): void {
                foreach (['visible_from', 'visible_until'] as $column) {
                    $table->addColumn(Column::editor()->setUnquotedName($column)->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
                }
            });
        }
        $this->applySchema($from, $to->create());
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Removing publication controls could expose content; restore a backup or repair forward.');
    }
}
