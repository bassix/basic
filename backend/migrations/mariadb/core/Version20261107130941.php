<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

// Harmless for the previous release: the unique index gets more columns, each with a default, so everything the old index allowed stays allowed.
final class Version20261107130941 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Typed blog taxonomy, stable category nodes, tag membership and category URL history (#758).';
    }

    public function up(Schema $schema): void
    {
        $terms = $this->connection->fetchAllAssociative('SELECT id, sort_order FROM blog_term ORDER BY sort_order, id');
        $translations = $this->connection->fetchAllAssociative('SELECT term_id, locale, slug FROM blog_term_translation');
        $target = $schema->edit()->modifyTableByUnquotedName('blog_term', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(8)->setDefaultValue('category')->create());
            $table->addColumn(Column::editor()->setUnquotedName('node_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create());
        })->modifyTableByUnquotedName('blog_term_translation', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(8)->setDefaultValue('category')->create());
            $table->addColumn(Column::editor()->setUnquotedName('parent_scope')->setTypeName(Types::STRING)->setLength(36)->setDefaultValue('root')->create());
            $table->dropIndexByUnquotedName('uniq_blog_term_slug');
            $table->addIndex(Index::editor()->setUnquotedName('uniq_blog_term_slug')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('kind', 'locale', 'parent_scope', 'slug')->create());
        })->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('tag_ids')->setTypeName(Types::JSON)->setDefaultValue('[]')->create());
        })->addTable(Table::editor()->setUnquotedName('blog_post_tag')->setColumns(
            Column::editor()->setUnquotedName('post_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            Column::editor()->setUnquotedName('term_id')->setTypeName(Types::STRING)->setLength(36)->create(),
        )->setIndexes(Index::editor()->setUnquotedName('idx_blog_tag')->setUnquotedColumnNames('term_id')->create())
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('post_id', 'term_id')->create())->create())
            ->addTable(Table::editor()->setUnquotedName('blog_term_alias')->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(64)->create(),
                Column::editor()->setUnquotedName('term_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                Column::editor()->setUnquotedName('path')->setTypeName(Types::TEXT)->create(),
                Column::editor()->setUnquotedName('source_type')->setTypeName(Types::STRING)->setLength(4)->create(),
            )->setIndexes(Index::editor()->setUnquotedName('idx_blog_alias_term')->setUnquotedColumnNames('term_id')->create())
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create())->create();
        $this->applySchema($schema, $target);

        // SQL: backfill structural references without replacing category identities, memberships or translations.
        $this->addSql('UPDATE blog_term SET node_id = id');

        if ([] !== $terms) {
            if (false === $this->connection->fetchOne('SELECT tree_key FROM tree_key WHERE tree_key = ?', ['blog:categories'])) {
                $this->addSql('INSERT INTO tree_key (tree_key, revision) VALUES (?, ?)', ['blog:categories', 0]);
            }

            foreach ($terms as $position => $term) {
                $this->addSql('INSERT INTO tree_node (id, tree_key, parent_id, sort_order, lft, rgt, depth) VALUES (?, ?, ?, ?, ?, ?, ?)', [$term['id'], 'blog:categories', null, $position, 2 * $position + 1, 2 * $position + 2, 0]);
            }
        }

        foreach ($translations as $translation) {
            $this->addSql('INSERT INTO blog_term_alias (id, term_id, locale, path, source_type) VALUES (?, ?, ?, ?, ?)', [hash('sha256', 'flat:' . $translation['locale'] . ':' . $translation['slug']), $translation['term_id'], $translation['locale'], $translation['slug'], 'flat']);
        }

        if (([] !== $terms || 0 < (int) $this->connection->fetchOne('SELECT COUNT(*) FROM blog_post')) && false === $this->connection->fetchOne('SELECT id FROM fixture_load WHERE id = ?', ['blog-taxonomy-initialized-v1'])) {
            $this->addSql('INSERT INTO fixture_load (id) VALUES (?)', ['blog-taxonomy-initialized-v1']);
        }
    }

    public function down(Schema $schema): void
    {
        // A flat legacy schema cannot represent duplicate sibling slugs; refuse before any destructive statement.
        $duplicate = $this->connection->fetchOne("SELECT COUNT(*) FROM blog_term_translation WHERE kind = 'category' GROUP BY locale, slug HAVING COUNT(*) > 1");
        $this->abortIf(false !== $duplicate, 'Flat rollback requires unique category slugs; rename duplicate siblings or restore the pre-upgrade backup.');
        // SQL: rollback removes the new tag feature and category structure, retaining original post/category identities.
        $this->addSql("DELETE FROM blog_term_translation WHERE kind = 'tag'");
        $this->addSql("DELETE FROM blog_term WHERE kind = 'tag'");
        $this->addSql('UPDATE tree_node SET parent_id = NULL WHERE tree_key = ?', ['blog:categories']);
        $this->addSql('DELETE FROM tree_node WHERE tree_key = ?', ['blog:categories']);
        $this->addSql('DELETE FROM tree_key WHERE tree_key = ?', ['blog:categories']);
        // Keep the initialization receipt: rollback/re-upgrade must not undo an operator's deleted default.
        $target = $schema->edit()->dropTableByUnquotedName('blog_post_tag')->dropTableByUnquotedName('blog_term_alias')
            ->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('tag_ids');
            })->modifyTableByUnquotedName('blog_term_translation', static function (TableEditor $table): void {
                $table->dropIndexByUnquotedName('uniq_blog_term_slug');
                $table->dropColumnByUnquotedName('kind');
                $table->dropColumnByUnquotedName('parent_scope');
                $table->addIndex(Index::editor()->setUnquotedName('uniq_blog_term_slug')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('locale', 'slug')->create());
            })->modifyTableByUnquotedName('blog_term', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('kind');
                $table->dropColumnByUnquotedName('node_id');
            })->create();
        $this->applySchema($schema, $target);
    }
}
