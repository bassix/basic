<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

/** Additive schema; block storage is shared by globally unique content ids until N7. */
final class ContentSchema
{
    public const array TABLES = ['page', 'page_translation', 'page_path', 'page_content', 'page_language_state', 'page_snapshot', 'page_category', 'page_tag', 'content'];

    public static function up(Schema $schema): Schema
    {
        $edit = $schema->edit();

        foreach (self::tables() as $table) {
            $edit->addTable($table);
        }

        foreach (['navigation_entry', 'content_block'] as $name) {
            $edit->modifyTableByUnquotedName($name, static function (TableEditor $table): void {
                $table->addColumn(self::column('access', Types::STRING, 16)->edit()->setDefaultValue('everyone')->create());
                $table->addColumn(self::column('access_groups', Types::JSON)->edit()->setDefaultValue('[]')->create());
            });
        }

        return $edit->create();
    }

    public static function down(Schema $schema): Schema
    {
        $edit = $schema->edit();

        foreach (array_reverse(self::TABLES) as $name) {
            $edit->dropTableByUnquotedName($name);
        }

        foreach (['navigation_entry', 'content_block'] as $name) {
            $edit->modifyTableByUnquotedName($name, static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('access')->dropColumnByUnquotedName('access_groups');
            });
        }

        return $edit->create();
    }

    /** @return list<Table> */
    private static function tables(): array
    {
        $access = [self::column('access', Types::STRING, 16)->edit()->setDefaultValue('everyone')->create(), self::column('access_groups', Types::JSON)->edit()->setDefaultValue('[]')->create()];
        $id = self::column('id', Types::STRING, 36);
        $pageId = self::column('page_id', Types::STRING, 36);
        $locale = self::column('locale', Types::STRING, 5);
        $version = self::column('version', Types::INTEGER)->edit()->setDefaultValue(1)->create();

        return [
            self::table('page', [$id, self::column('node_id', Types::STRING, 36), self::column('type', Types::STRING, 16), self::column('updated_at', Types::DATETIME_IMMUTABLE), $version, self::flag('trashed'), self::date('published_at'), self::date('visible_from'), self::date('visible_until'), self::column('teaser_media_id', Types::STRING, 36)->edit()->setNotNull(false)->create(), self::column('listing_type', Types::STRING, 8)->edit()->setNotNull(false)->create(), self::flag('include_sub_listings', true), self::column('members', Types::JSON)->edit()->setDefaultValue('[]')->create(), ...$access], ['id'], [self::unique('uniq_page_node', ['node_id'])]),
            self::table('page_translation', [$pageId, $locale, self::column('title', Types::STRING, 200), self::column('slug', Types::STRING, 160), self::flag('slug_automatic', true), self::column('excerpt', Types::STRING, 300), self::column('seo_title', Types::STRING, 200), self::column('meta_description', Types::STRING, 160), self::flag('noindex'), self::flag('nofollow'), self::column('search_text', Types::STRING, 1024)], ['page_id', 'locale']),
            // Full paths exceed MariaDB's index key limit; the hash enforces locale/path uniqueness.
            self::table('page_path', [$pageId->edit()->setNotNull(false)->create(), self::column('entry_id', Types::STRING, 36)->edit()->setNotNull(false)->create(), $locale, self::column('path', Types::TEXT), self::column('path_key', Types::STRING, 64), self::flag('current')], ['locale', 'path_key'], [Index::editor()->setUnquotedName('idx_page_path_page')->setUnquotedColumnNames('page_id', 'locale', 'current')->create()]),
            self::table('page_content', [$pageId, self::column('content_id', Types::STRING, 36), self::column('zone', Types::STRING, 32)->edit()->setDefaultValue('main')->create(), self::column('position', Types::INTEGER)], ['page_id', 'content_id'], [self::unique('uniq_page_content_position', ['page_id', 'zone', 'position']), self::index('idx_page_content_content', ['content_id'])]),
            self::table('page_language_state', [$pageId, $locale, self::column('state', Types::STRING, 11), self::column('draft_snapshot_id', Types::STRING, 36)->edit()->setNotNull(false)->create(), self::column('published_snapshot_id', Types::STRING, 36)->edit()->setNotNull(false)->create(), self::date('publish_at'), self::date('published_at'), $version], ['page_id', 'locale'], [self::index('idx_page_language_due', ['state', 'publish_at'])]),
            self::table('page_snapshot', [$id, $pageId, $locale, self::column('kind', Types::STRING, 9), self::column('fields', Types::JSON), self::column('contents', Types::JSON), self::column('teaser_media_id', Types::STRING, 36)->edit()->setNotNull(false)->create(), self::column('digest', Types::STRING, 64), self::column('created_at', Types::DATETIME_IMMUTABLE), self::column('created_by', Types::STRING, 36)->edit()->setNotNull(false)->create()], ['id'], [self::index('idx_page_snapshot_history', ['page_id', 'locale', 'created_at'])]),
            self::table('page_category', [$pageId, self::column('term_id', Types::STRING, 36)], ['page_id', 'term_id'], [self::index('idx_page_category_term', ['term_id'])]),
            self::table('page_tag', [$pageId, self::column('term_id', Types::STRING, 36)], ['page_id', 'term_id'], [self::index('idx_page_tag_term', ['term_id'])]),
            self::table('content', [$id, self::column('name', Types::STRING, 120), self::column('type', Types::STRING, 16), self::column('updated_at', Types::DATETIME_IMMUTABLE), self::flag('trashed'), $version, ...$access], ['id']),
        ];
    }

    /** @param non-empty-string $name */
    private static function flag(string $name, bool $default = false): Column
    {
        return self::column($name, Types::BOOLEAN)->edit()->setDefaultValue($default)->create();
    }

    /** @param non-empty-string $name */
    private static function date(string $name): Column
    {
        return self::column($name, Types::DATETIME_IMMUTABLE)->edit()->setNotNull(false)->create();
    }

    /** @param non-empty-string $name */
    private static function column(string $name, string $type, ?int $length = null): Column
    {
        $column = Column::editor()->setUnquotedName($name)->setTypeName($type);

        if (null !== $length) {
            $column->setLength($length);
        }

        return $column->create();
    }

    /** @param non-empty-string $name
     * @param non-empty-list<non-empty-string> $columns */
    private static function index(string $name, array $columns): Index
    {
        return Index::editor()->setUnquotedName($name)->setUnquotedColumnNames(...$columns)->create();
    }

    /** @param non-empty-string $name
     * @param non-empty-list<non-empty-string> $columns */
    private static function unique(string $name, array $columns): Index
    {
        return Index::editor()->setUnquotedName($name)->setUnquotedColumnNames(...$columns)->setType(IndexType::UNIQUE)->create();
    }

    /** @param non-empty-string $name
     * @param list<Column> $columns
     * @param non-empty-list<non-empty-string> $primary
     * @param list<Index> $indexes */
    private static function table(string $name, array $columns, array $primary, array $indexes = []): Table
    {
        return Table::editor()->setUnquotedName($name)->setColumns(...$columns)->setIndexes(...$indexes)->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames(...$primary)->create())->create();
    }
}
