<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261108031400 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Derive title/slug search text with the same Unicode folding on all engines (#758).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post_translation', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('search_text')->setTypeName(Types::STRING)->setLength(1024)->setNotNull(true)->setDefaultValue('')->create());
        })->create());

        // SQL: derive Unicode search text without changing the original title, slug or post content.
        foreach ($this->connection->iterateAssociative('SELECT id, title, slug FROM blog_post_translation') as $row) {
            $this->addSql('UPDATE blog_post_translation SET search_text = :text WHERE id = :id', [
                'text' => mb_strtolower((string) $row['title'] . "\n" . (string) $row['slug'], 'UTF-8'),
                'id'   => $row['id'],
            ]);
        }
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post_translation', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('search_text');
        })->create());
    }
}
