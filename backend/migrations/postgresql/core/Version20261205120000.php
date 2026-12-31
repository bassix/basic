<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the column gets longer, from 60 to 100 characters.
final class Version20261205120000 extends SchemaMigration
{
    private const int AUTHOR_NAME_LENGTH = 100;
    private const int LEGACY_NAME_LENGTH = 60;

    public function getDescription(): string
    {
        return 'Keep complete account names in comment attribution snapshots (#1968).';
    }

    public function up(Schema $schema): void
    {
        $this->resize($schema, self::AUTHOR_NAME_LENGTH);
    }

    public function down(Schema $schema): void
    {
        $length = $this->platform->getLengthExpression('author_name');
        $sql = 'SELECT COUNT(*) FROM post_comment WHERE ' . $length . ' > ?';
        $longNames = (int) $this->connection->fetchOne($sql, [self::LEGACY_NAME_LENGTH], [Types::INTEGER]);
        $this->abortIf($longNames > 0, 'Existing author names exceed the legacy limit; shortening them would lose data.');
        $this->resize($schema, self::LEGACY_NAME_LENGTH);
    }

    private function resize(Schema $schema, int $length): void
    {
        $this->applySchema($schema, $schema->edit()
            ->modifyTableByUnquotedName('post_comment', static function (TableEditor $table) use ($length): void {
                $table->modifyColumnByUnquotedName('author_name', static function (ColumnEditor $column) use ($length): void {
                    $column->setLength($length);
                });
            })->create());
    }
}
