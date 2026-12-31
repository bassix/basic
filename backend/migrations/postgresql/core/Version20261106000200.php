<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Shared\Infrastructure\Persistence\SchemaMigration;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;

final class Version20261106000200 extends SchemaMigration
{
    public function getDescription(): string
    {
        return 'Blog posts, translated categories and relational membership (#689); media UUIDs have no FK.';
    }

    public function up(Schema $schema): void
    {
        $this->abortIf(!$this->connection->getDatabasePlatform() instanceof PostgreSQLPlatform, 'Wrong database platform.');
        $target = $schema->edit();
        $target->addTable(Table::editor()
            ->setUnquotedName('blog_post')
            ->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('category_ids')->setTypeName(Types::JSON)->create(),
                Column::editor()->setUnquotedName('status')->setTypeName(Types::STRING)->setLength(9)->create(),
                Column::editor()->setUnquotedName('published_at')->setTypeName(Types::DATETIME_IMMUTABLE)->setNotNull(false)->create(),
                Column::editor()->setUnquotedName('teaser_media_id')->setTypeName(Types::STRING)->setLength(36)->setNotNull(false)->create(),
            )
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(
                Index::editor()->setUnquotedName('idx_blog_public')->setUnquotedColumnNames('status', 'published_at')->create(),
            )
            ->create());
        $target->addTable(Table::editor()
            ->setUnquotedName('blog_post_translation')
            ->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('post_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                Column::editor()->setUnquotedName('title')->setTypeName(Types::STRING)->setLength(200)->create(),
                Column::editor()->setUnquotedName('slug')->setTypeName(Types::STRING)->setLength(160)->create(),
                Column::editor()->setUnquotedName('excerpt')->setTypeName(Types::STRING)->setLength(300)->create(),
                Column::editor()->setUnquotedName('body_markdown')->setTypeName(Types::TEXT)->setLength(262144)->create(),
                Column::editor()->setUnquotedName('seo_title')->setTypeName(Types::STRING)->setLength(200)->setNotNull(false)->create(),
                Column::editor()->setUnquotedName('meta_description')->setTypeName(Types::STRING)->setLength(160)->setNotNull(false)->create(),
                Column::editor()->setUnquotedName('noindex')->setTypeName(Types::BOOLEAN)->create(),
                Column::editor()->setUnquotedName('nofollow')->setTypeName(Types::BOOLEAN)->create(),
            )
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(
                Index::editor()->setUnquotedName('uniq_blog_post_locale')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('post_id', 'locale')->create(),
                Index::editor()->setUnquotedName('uniq_blog_post_slug')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('locale', 'slug')->create(),
            )
            ->create());
        $target->addTable(Table::editor()
            ->setUnquotedName('blog_term')
            ->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('sort_order')->setTypeName(Types::SMALLINT)->create(),
            )
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->create());
        $target->addTable(Table::editor()
            ->setUnquotedName('blog_term_translation')
            ->setColumns(
                Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('term_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('locale')->setTypeName(Types::STRING)->setLength(5)->create(),
                Column::editor()->setUnquotedName('name')->setTypeName(Types::STRING)->setLength(100)->create(),
                Column::editor()->setUnquotedName('slug')->setTypeName(Types::STRING)->setLength(160)->create(),
            )
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(
                Index::editor()->setUnquotedName('uniq_blog_term_locale')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('term_id', 'locale')->create(),
                Index::editor()->setUnquotedName('uniq_blog_term_slug')->setType(IndexType::UNIQUE)->setUnquotedColumnNames('locale', 'slug')->create(),
            )
            ->create());
        $target->addTable(Table::editor()
            ->setUnquotedName('blog_post_category')
            ->setColumns(
                Column::editor()->setUnquotedName('post_id')->setTypeName(Types::STRING)->setLength(36)->create(),
                Column::editor()->setUnquotedName('term_id')->setTypeName(Types::STRING)->setLength(36)->create(),
            )
            ->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('post_id', 'term_id')->create())
            ->setIndexes(
                Index::editor()->setUnquotedName('idx_blog_category')->setUnquotedColumnNames('term_id')->create(),
            )
            ->create());
        $this->applySchema($schema, $target->create());
    }

    public function down(Schema $schema): void
    {
        $target = $schema->edit();
        $target->dropTableByUnquotedName('blog_post_category');
        $target->dropTableByUnquotedName('blog_term_translation');
        $target->dropTableByUnquotedName('blog_term');
        $target->dropTableByUnquotedName('blog_post_translation');
        $target->dropTableByUnquotedName('blog_post');
        $this->applySchema($schema, $target->create());
    }
}
