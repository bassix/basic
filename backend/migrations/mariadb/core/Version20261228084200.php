<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: up() only adds nullable columns that older writers can omit. Only down() drops them.
final class Version20261228084200 extends SchemaMigration
{
    private const array TABLES = ['blog_post_translation', 'content_snapshot', 'page_translation'];

    public function getDescription(): string
    {
        return 'Optional lead picture captions on post translations and their snapshots.';
    }

    public function up(Schema $schema): void
    {
        $this->changeColumns($schema, true);
    }

    public function down(Schema $schema): void
    {
        // Check every table before scheduling any DDL. MariaDB can commit each drop separately.
        foreach (self::TABLES as $name) {
            $this->abortIf(
                false !== $this->connection->fetchOne('SELECT 1 FROM ' . $name . ' WHERE LENGTH(teaser_caption) > 0 LIMIT 1'),
                'Cannot roll back while lead picture captions exist in ' . $name . '. Keep the nullable columns.',
            );
        }

        $this->changeColumns($schema, false);
    }

    private function changeColumns(Schema $schema, bool $add): void
    {
        // The schema filter hides the DBAL tables. Page snapshots already store their fields as JSON.
        foreach (self::TABLES as $name) {
            if (!$schema->hasTable($name)) {
                $schema = $schema->edit()->addTable($this->sm->introspectTableByUnquotedName($name))->create();
            }

            $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName($name, static function (TableEditor $table) use ($add): void {
                if ($add) {
                    $table->addColumn(Column::editor()->setUnquotedName('teaser_caption')->setTypeName(Types::TEXT)->setNotNull(false)->create());
                } else {
                    $table->dropColumnByUnquotedName('teaser_caption');
                }
            })->create());
        }
    }
}
