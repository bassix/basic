<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261107152445 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Timestamp post versions for stable Atom updated values (#758).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('updated_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create());
        })->create());
        // SQL: legacy published rows have a truthful publication timestamp, not a known edit timestamp.
        $this->addSql('UPDATE blog_post SET updated_at = published_at WHERE published_at IS NOT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('updated_at');
        })->create());
    }
}
