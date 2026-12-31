<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Content\Infrastructure\Persistence\ContentSchema;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;

final class Version20261127010000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Add v4 pages and reusable contents beside v3, without migrating data (#1855).';
    }

    public function up(Schema $schema): void
    {
        $schema = $this->withTables($schema, ['content_block']);
        // DBAL has no CHECK model. ADD COLUMN CHECK works on all three engines,
        // including SQLite, without rebuilding the new table.
        $next = ContentSchema::up($schema)->edit()->modifyTableByUnquotedName('page_path', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('entry_id');
        })->create();
        $this->applySchema($schema, $next);
        // SQL: exactly one page or Structure entry owns each address under the shared primary key.
        $this->addSql('ALTER TABLE page_path ADD COLUMN entry_id VARCHAR(36) DEFAULT NULL CHECK ((page_id IS NULL AND entry_id IS NOT NULL) OR (page_id IS NOT NULL AND entry_id IS NULL))');
    }

    public function down(Schema $schema): void
    {
        $schema = $this->withTables($schema, ['content_block', ...ContentSchema::TABLES]);
        // SQL: remove the Structure entries of v4 pages (the development fixture creates them) before their pages go; children first, because of the parent key.
        $this->addSql('UPDATE tree_node SET parent_id = NULL WHERE parent_id IN (SELECT node_id FROM page)');
        $this->addSql('DELETE FROM navigation_entry WHERE id IN (SELECT node_id FROM page)');
        $this->addSql('DELETE FROM tree_node WHERE id IN (SELECT node_id FROM page)');
        $this->renumberPageTrees();
        // SQL: remove only v4-owned rows from the shared storage before dropping their owners.
        $this->addSql('DELETE FROM content_block_text WHERE block_id IN (SELECT b.block_id FROM content_block b JOIN content c ON c.id = b.content_id)');
        // SQL: retain every legacy block, state and snapshot while reversing the new model.
        $this->addSql('DELETE FROM content_block WHERE content_id IN (SELECT id FROM content)');
        $this->addSql('DELETE FROM content_language_state WHERE content_id IN (SELECT id FROM content)');
        $this->addSql('DELETE FROM content_snapshot WHERE content_id IN (SELECT id FROM content)');
        $this->applySchema($schema, ContentSchema::down($schema));
    }

    /** Queue the shared tree module's removal result before the page ownership table is dropped. */
    private function renumberPageTrees(): void
    {
        $owned = array_fill_keys(array_map(strval(...), $this->connection->fetchFirstColumn('SELECT node_id FROM page')), true);
        $keys = $this->connection->fetchFirstColumn('SELECT DISTINCT n.tree_key FROM tree_node n JOIN page p ON p.node_id = n.id');

        foreach ($keys as $key) {
            $rows = $this->connection->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key = ? ORDER BY lft', [$key]);
            $tree = new TreeStructure(array_map(static fn (array $row): TreePosition => new TreePosition((string) $row['id'], null === $row['parent_id'] ? null : (string) $row['parent_id'], (int) $row['sort_order'], (int) $row['lft'], (int) $row['rgt'], (int) $row['depth']), $rows));
            $this->abortIf([] !== $tree->violations(), 'Cannot roll back pages in an invalid Structure tree.');

            foreach ($rows as $row) {
                if (isset($owned[(string) $row['id']])) {
                    // Match the SQL's root reassignment, retaining every surviving descendant.
                    $tree->delete((string) $row['id'], TreeChildPolicy::Reassign, null);
                }
            }

            foreach ($tree->positions() as $node) {
                // SQL: close interval and sibling-order gaps even for editor-created pages in the middle of a tree.
                $this->addSql('UPDATE tree_node SET parent_id = ?, sort_order = ?, lft = ?, rgt = ?, depth = ? WHERE id = ?', [$node->parentId, $node->sortOrder, $node->lft, $node->rgt, $node->depth, $node->id], [null === $node->parentId ? ParameterType::NULL : ParameterType::STRING, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::INTEGER, ParameterType::STRING]);
            }
            // SQL: invalidate clients' old Structure revisions after removing page entries.
            $this->addSql('UPDATE tree_key SET revision = revision + 1 WHERE tree_key = ?', [$key], [ParameterType::STRING]);
        }
    }

    /** @param list<non-empty-string> $names */
    private function withTables(Schema $schema, array $names): Schema
    {
        foreach ($names as $name) {
            if (!$schema->hasTable($name)) {
                $schema = $schema->edit()->addTable($this->sm->introspectTableByUnquotedName($name))->create();
            }
        }

        return $schema;
    }
}
