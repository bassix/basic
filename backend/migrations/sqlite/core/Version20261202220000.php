<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

final class Version20261202220000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Align the SQLite MIME declaration with the 255-character mapping; preserve all attachment data (#2008).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof SQLitePlatform, 'This migration requires SQLite.');
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('contact_attachment', static function (TableEditor $table): void {
                $table->modifyColumnByUnquotedName('mime', static function (ColumnEditor $column): void {
                    $column->setLength(255);
                });
            })->create());
    }

    public function down(Schema $schema): void
    {
        $this->abortIf(!$this->platform instanceof SQLitePlatform, 'This migration requires SQLite.');

        // Earlier code accepts the wider declaration, so retain it without rebuilding the attachment table.
    }
}
