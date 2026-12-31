<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261109110000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Typed root metadata and consumer catalog revisions without structural initialization (#879).';
    }

    public function up(Schema $schema): void
    {
        // SQL: legacy category ownership must be unambiguous; unrelated shared trees are left untouched.
        $unknown = $this->connection->fetchOne("SELECT COUNT(t.id) FROM blog_term t LEFT JOIN tree_node n ON n.id = t.node_id WHERE t.kind = 'category' AND (n.id IS NULL OR n.tree_key <> 'blog:categories')");
        $this->abortIf(0 < (int) $unknown, 'Root backfill requires existing categories to belong to blog:categories.');
        $target = $schema->edit()->addTable(Table::editor()->setUnquotedName('tree_root_catalog')->setColumns(
            Column::editor()->setUnquotedName('consumer')->setTypeName(Types::STRING)->setLength(32)->create(),
            Column::editor()->setUnquotedName('revision')->setTypeName(Types::INTEGER)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('consumer')->create())->create())
            ->addTable(Table::editor()->setUnquotedName('tree_root')->setColumns(
                Column::editor()->setUnquotedName('tree_key')->setTypeName(Types::STRING)->setLength(64)->create(),
                Column::editor()->setUnquotedName('consumer')->setTypeName(Types::STRING)->setLength(32)->create(),
                Column::editor()->setUnquotedName('purpose')->setTypeName(Types::STRING)->setLength(16)->create(),
                Column::editor()->setUnquotedName('labels')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('sort_order')->setTypeName(Types::INTEGER)->create(),
            )->setIndexes(Index::editor()->setUnquotedName('idx_tree_root_order')->setUnquotedColumnNames('consumer', 'sort_order')->create())
                ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('tree_key')->create())->create())->create();
        $this->applySchema($schema, $target);

        // SQL: deterministic display-only backfill; deliberately never creates or rewrites a tree_key row.
        foreach ([
            ['blog.taxonomy', 'blog:categories', 'taxonomy', ['en' => 'Blog categories', 'de' => 'Blogkategorien', 'pl' => 'Kategorie bloga', 'fr' => 'Catégories du blog', 'es' => 'Categorías del blog', 'nl' => 'Blogcategorieën', 'it' => 'Categorie del blog']],
            ['site.navigation', 'nav:main', 'navigation', ['en' => 'Main navigation', 'de' => 'Hauptnavigation', 'pl' => 'Nawigacja główna', 'fr' => 'Navigation principale', 'es' => 'Navegación principal', 'nl' => 'Hoofdnavigatie', 'it' => 'Navigazione principale']],
        ] as [$consumer, $key, $purpose, $labels]) {
            $this->addSql('INSERT INTO tree_root_catalog (consumer, revision) VALUES (?, ?)', [$consumer, 0]);
            $this->addSql('INSERT INTO tree_root (tree_key, consumer, purpose, labels, sort_order) VALUES (?, ?, ?, ?, ?)', [$key, $consumer, $purpose, json_encode($labels, \JSON_THROW_ON_ERROR), 0]);
        }
    }

    public function down(Schema $schema): void
    {
        // SQL: an old application cannot operate custom roots; refuse before scheduling any DDL.
        $custom = $this->connection->fetchOne('SELECT COUNT(tree_key) FROM tree_root WHERE tree_key NOT IN (?, ?)', ['blog:categories', 'nav:main']);
        $this->abortIf(0 < (int) $custom, 'Custom roots exist. Use a forward fix or a paired pre-feature application/database restore.');
        $this->applySchema($schema, $schema->edit()->dropTableByUnquotedName('tree_root')->dropTableByUnquotedName('tree_root_catalog')->create());
    }
}
