<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261107000100 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Media library metadata and portable title/filename search and sort (#765 A1).';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $expanded = $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            foreach (['caption' => Types::JSON, 'original_bytes' => Types::INTEGER, 'uploaded_at' => Types::DATETIME_IMMUTABLE, 'search_text' => Types::TEXT] as $name => $type) {
                $table->addColumn(Column::editor()->setUnquotedName($name)->setTypeName($type)->setNotNull(false)->create());
            }

            foreach (['filename' => 255, 'mime' => 100, 'name_sort' => 500] as $name => $length) {
                $table->addColumn(Column::editor()->setUnquotedName($name)->setTypeName(Types::STRING)->setLength($length)->setNotNull(false)->create());
            }
        })->create();
        $this->applySchema($schema, $expanded);
        // SQL: initialize only derived fields; unknown historical filename, bytes, MIME and time remain NULL.
        $this->addSql('UPDATE media_asset SET caption = ?, search_text = ?, name_sort = ?', ['{}', '', '']);
        // SQL: read existing translations and configured default language for a portable, Unicode-aware backfill.
        $locale = $this->connection->fetchOne('SELECT default_locale FROM settings WHERE id = 1');

        foreach ($this->connection->iterateAssociative('SELECT id, title FROM media_asset') as $row) {
            /** @var array<string, string> $titles */
            $titles = json_decode((string) $row['title'], true, flags: JSON_THROW_ON_ERROR);
            $text = implode(' ', [...$titles, '']);
            $name = trim($titles[false === $locale ? '' : (string) $locale] ?? '');

            if (class_exists(\Normalizer::class)) {
                $text = (false === ($normalized = \Normalizer::normalize($text, \Normalizer::FORM_C)) ? $text : $normalized);
                $name = (false === ($normalized = \Normalizer::normalize($name, \Normalizer::FORM_C)) ? $name : $normalized);
            }
            // SQL: parameterized data backfill, no engine-specific JSON operators and no fabricated metadata.
            $this->addSql('UPDATE media_asset SET search_text = ?, name_sort = ? WHERE id = ?', [mb_strtolower($text), mb_strtolower($name), $row['id']]);
        }
        // DBAL rebuilds SQLite when changing nullability, preserving existing rows, constraints and indexes.
        $this->applySchema($expanded, $expanded->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            foreach (['caption', 'search_text', 'name_sort'] as $name) {
                $table->modifyColumnByUnquotedName($name, static function (ColumnEditor $column): void { $column->setNotNull(true); });
            }
        })->create());
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('media_asset', static function (TableEditor $table): void {
            foreach (['caption', 'filename', 'original_bytes', 'mime', 'uploaded_at', 'search_text', 'name_sort'] as $name) {
                $table->dropColumnByUnquotedName($name);
            }
        })->create());
    }
}
