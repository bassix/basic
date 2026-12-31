<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Index;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Schema\TableEditor;
use Doctrine\DBAL\Types\Types;

/** Version20261205100000's portable schema; no cascading foreign keys may erase a discussion. */
final class CommentSchema
{
    public static function up(Schema $schema): Schema
    {
        return $schema->edit()->addTable(self::table())
            ->modifyTableByUnquotedName('page', static function (TableEditor $table): void {
                $column = self::column('comments_open', Types::BOOLEAN)->edit()->setDefaultValue(true)->create();
                $table->addColumn($column);
            })->create();
    }

    public static function down(Schema $schema): Schema
    {
        return $schema->edit()->dropTableByUnquotedName('post_comment')
            ->modifyTableByUnquotedName('page', static function (TableEditor $table): void {
                $table->dropColumnByUnquotedName('comments_open');
            })->create();
    }

    private static function table(): Table
    {
        return Table::editor()->setUnquotedName('post_comment')->setColumns(
            self::column('id', Types::STRING, 36),
            self::column('post_id', Types::STRING, 36),
            self::column('post_title', Types::STRING, 200),
            self::column('locale', Types::STRING, 5),
            self::column('parent_id', Types::STRING, 36, true),
            self::column('author_kind', Types::STRING, 8),
            self::column('account_id', Types::STRING, 36, true),
            self::column('author_name', Types::STRING, 60),
            self::column('author_email', Types::STRING, 254, true),
            self::column('message', Types::TEXT),
            self::column('content_hash', Types::STRING, 64),
            self::column('status', Types::STRING, 8),
            self::column('prior_status', Types::STRING, 8, true),
            self::column('created_at', Types::DATETIME_IMMUTABLE),
            self::column('status_at', Types::DATETIME_IMMUTABLE),
            self::column('status_by', Types::STRING, 36, true),
            self::column('edited_at', Types::DATETIME_IMMUTABLE, nullable: true),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())
            ->setIndexes(
                self::index('idx_comment_public', ['post_id', 'locale', 'status', 'created_at']),
                self::index('idx_comment_status', ['status', 'created_at']),
                self::index('idx_comment_parent', ['parent_id']),
                self::index('idx_comment_account', ['account_id']),
                self::index('idx_comment_email', ['author_email']),
                self::index('idx_comment_hash', ['content_hash', 'created_at']),
            )->create();
    }

    /** @param non-empty-string $name */
    private static function column(string $name, string $type, ?int $length = null, bool $nullable = false): Column
    {
        return Column::editor()->setUnquotedName($name)->setTypeName($type)->setLength($length)->setNotNull(!$nullable)->create();
    }

    /**
     * @param non-empty-string                 $name
     * @param non-empty-list<non-empty-string> $columns
     */
    private static function index(string $name, array $columns): Index
    {
        return Index::editor()->setUnquotedName($name)->setUnquotedColumnNames(...$columns)->create();
    }
}
