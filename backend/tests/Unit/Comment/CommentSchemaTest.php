<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Comment\Infrastructure\Persistence\CommentSchema;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Schema\Comparator;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;
use Doctrine\DBAL\Schema\PrimaryKeyConstraint;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\DBAL\Schema\Table;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class CommentSchemaTest extends TestCase
{
    public function testTheAdditiveSchemaCompilesOnAllThreePlatformsAndKeepsExistingRows(): void
    {
        $before = new Schema([Table::editor()->setUnquotedName('page')->setColumns(
            Column::editor()->setUnquotedName('id')->setTypeName(Types::STRING)->setLength(36)->create(),
        )->setPrimaryKeyConstraint(PrimaryKeyConstraint::editor()->setUnquotedColumnNames('id')->create())->create()]);
        $after = CommentSchema::up($before);

        foreach ([new SQLitePlatform(), new MariaDBPlatform(), new PostgreSQLPlatform()] as $platform) {
            $comparator = new Comparator($platform);
            $diff = $comparator->compareSchemas($before, $after);
            self::assertNotEmpty($platform->getAlterSchemaSQL($diff), $platform::class);
            $down = $comparator->compareSchemas($after, CommentSchema::down($after));
            self::assertNotEmpty($platform->getAlterSchemaSQL($down), $platform::class);
            self::assertTrue($comparator->compareSchemas($before, CommentSchema::down($after))->isEmpty(), $platform::class);
        }

        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $platform = $db->getDatabasePlatform();

        foreach ($before->toSql($platform) as $sql) {
            $db->executeStatement($sql);
        }
        $db->insert('page', ['id' => 'existing-post']);
        $manager = $db->createSchemaManager();

        foreach ($platform->getAlterSchemaSQL($manager->createComparator()->compareSchemas($before, $after)) as $sql) {
            $db->executeStatement($sql);
        }
        self::assertSame(['existing-post'], $db->fetchFirstColumn('SELECT id FROM page WHERE comments_open = TRUE'));
        $names = array_map(static fn (OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(), $manager->introspectTableNames());
        self::assertContains('post_comment', $names);

        foreach ($platform->getAlterSchemaSQL($manager->createComparator()->compareSchemas($after, CommentSchema::down($after))) as $sql) {
            $db->executeStatement($sql);
        }
        self::assertSame(['existing-post'], $db->fetchFirstColumn('SELECT id FROM page'));
        $names = array_map(static fn (OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(), $manager->introspectTableNames());
        self::assertNotContains('post_comment', $names);
        $db->close();
    }
}
