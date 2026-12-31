<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

final class Version20261111011000 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Explicit content kind page|post; existing rows are classified deterministically (#934).';
    }

    public function up(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->addColumn(Column::editor()->setUnquotedName('kind')->setTypeName(Types::STRING)->setLength(8)->setDefaultValue('post')->create());
        })->create());
        // Content with a Page placement that is not a Listing member is a page; everything else (blog posts, Listing members) is a post.
        $members = $pages = [];

        foreach ($this->connection->fetchAllAssociative('SELECT id, kind, content_id, members FROM managed_page') as $row) {
            $list = json_decode((string) $row['members'], true);

            foreach (\is_array($list) ? $list : [] as $member) {
                $members[(string) $member] = true;
            }

            if ('page' === $row['kind'] && null !== $row['content_id']) {
                $pages[(string) $row['id']] = (string) $row['content_id'];
            }
        }
        $this->addSql("UPDATE blog_post SET kind = 'post'");

        foreach (array_chunk(array_values(array_diff_key($pages, $members)), 200) as $ids) {
            $this->addSql("UPDATE blog_post SET kind = 'page' WHERE id IN (" . implode(',', array_fill(0, \count($ids), '?')) . ')', $ids);
        }
    }

    public function down(Schema $schema): void
    {
        $this->applySchema($schema, $schema->edit()->modifyTableByUnquotedName('blog_post', static function (TableEditor $table): void {
            $table->dropColumnByUnquotedName('kind');
        })->create());
    }
}
