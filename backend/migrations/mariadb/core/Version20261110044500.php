<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261110044500 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Attach stable media folder identities to the shared nested set without changing assets or paths.';
    }

    public function up(Schema $schema): void
    {
        $rows = $this->connection->createQueryBuilder()->select('id', 'parent_id')->from('media_folder')->orderBy('name_lower')->addOrderBy('id')->fetchAllAssociative();
        $this->abortIf(count($rows) > 10000, 'The media folder forest exceeds the supported size.');
        $order = [];
        $nodes = [];

        foreach ($rows as $row) {
            $parent = $row['parent_id'];
            $position = $order[$parent ?? ''] ?? 0;
            $nodes[] = new TreePosition((string) $row['id'], $parent, $position);
            $order[$parent ?? ''] = $position + 1;
        }
        $positions = new TreeStructure($nodes)->positions();

        foreach ($positions as $node) {
            $this->abortIf($node->depth > 31, 'The media folder forest exceeds the supported depth.');
        }
        // SQL: data-only initialization, using the shared deterministic numbering and stable existing IDs.
        $this->addSql('INSERT INTO tree_key (tree_key, revision) VALUES (?, ?)', ['media:folders', 0]);

        foreach ($positions as $node) {
            $this->addSql('INSERT INTO tree_node (id, tree_key, parent_id, sort_order, lft, rgt, depth) VALUES (?, ?, ?, ?, ?, ?, ?)', [$node->id, 'media:folders', $node->parentId, $node->sortOrder, $node->lft, $node->rgt, $node->depth]);
        }
    }

    public function down(Schema $schema): void
    {
        // SQL: remove only the derived Media structure. Folder identities, adjacency and assets remain intact.
        $this->addSql('UPDATE tree_node SET parent_id = NULL WHERE tree_key = ?', ['media:folders']);
        $this->addSql('DELETE FROM tree_node WHERE tree_key = ?', ['media:folders']);
        $this->addSql('DELETE FROM tree_key WHERE tree_key = ?', ['media:folders']);
    }
}
