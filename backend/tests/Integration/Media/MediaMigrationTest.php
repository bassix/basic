<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class MediaMigrationTest extends KernelTestCase
{
    use CommittedSettings;

    public function testMigratedSchemaMatchesMappingAndSqliteUpgradePreservesLegacyRows(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $sm = $em->getConnection()->createSchemaManager();
        $mapping = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(MediaAsset::class), $em->getClassMetadata(MediaFolder::class)]);
        $expected = $mapping->getTable('media_asset');
        self::assertTrue($sm->createComparator()->compareTables($sm->introspectTableByUnquotedName('media_asset'), $expected)->isEmpty());
        $folderMapping = $mapping->getTable('media_folder');

        if ($em->getConnection()->getDatabasePlatform() instanceof MariaDBPlatform) {
            // XML is shared by three platforms; this intentional MariaDB-only collation defines exact normalized equality.
            $folderMapping = $folderMapping->edit()->modifyColumnByUnquotedName('name_lower', static function (ColumnEditor $column): void {
                $column->setCollation('utf8mb4_bin');
            })->create();
        }
        self::assertTrue($sm->createComparator()->compareTables($sm->introspectTableByUnquotedName('media_folder'), $folderMapping)->isEmpty());

        if (!$em->getConnection()->getDatabasePlatform() instanceof SQLitePlatform) {
            return; // Server engines run mapping parity above; the disposable rebuild is SQLite-specific.
        }
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $db->executeStatement('CREATE TABLE settings (id SMALLINT PRIMARY KEY, default_locale VARCHAR(5) NOT NULL)');
        $db->insert('settings', ['id' => 1, 'default_locale' => 'de']);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);

        $beforeTrash = [];

        foreach (['20261106000100', '20261107000100', '20261107000200', '20261108170000', '20261110030000', '20261120120000', '20261126180000', '20261127061500', '20261222210000', '20261228213300'] as $version) {
            if ('20261126180000' === $version) {
                $legacy = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', ['legacy']);
                self::assertIsArray($legacy);

                foreach (['filename', 'original_bytes', 'mime', 'folder_id', 'uploaded_at', 'upload_operation'] as $field) {
                    self::assertNull($legacy[$field], 'Earlier migrations preserve unknown ' . $field);
                }
                $db->insert('media_folder', ['id' => 'folder', 'name' => 'Canary', 'name_lower' => 'canary', 'parent_scope' => 'root', 'version' => 3, 'created_at' => '2026-11-26 00:00:00']);
                $db->update('media_asset', ['folder_id' => 'folder', 'filename' => 'canary.png', 'mime' => 'image/png', 'original_bytes' => 123, 'release_revision' => 4, 'released_profile' => 'v1-' . str_repeat('a', 64), 'released_variants' => '[]', 'release_evidence' => '{"kind":"canary-release"}'], ['id' => 'legacy']);
                $beforeTrash = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', ['legacy']);
                self::assertIsArray($beforeTrash);
            }
            $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\\Core\\Version' . $version))->getMigration()::class;
            $migration = new $class($db, new NullLogger());
            $migration->up($db->createSchemaManager()->introspectSchema());

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }

            if ('20261106000100' === $version) {
                $db->insert('media_asset', ['id' => 'legacy', 'kind' => 'image', 'asset_key' => 'legacy-key', 'title' => json_encode(['de' => 'Älter', 'pl' => 'ŻÓŁĆ'], JSON_THROW_ON_ERROR), 'alt' => '{}', 'status' => 'ready', 'width' => 8, 'height' => 8, 'variants' => '[{"url":"/media/legacy/8.webp"}]', 'version' => 7, 'hash' => str_repeat('a', 64)]);
            }
        }
        $row = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', ['legacy']);
        self::assertIsArray($row);
        self::assertSame(0, (int) $row['trashed']);
        self::assertNull($row['former_folder_name']);
        // The upgrade names nothing (#2596): the released legacy image keeps the address it has, without a name.
        self::assertNull($row['public_name']);
        self::assertNull($row['origin']);
        $withoutTrash = $row;
        unset($withoutTrash['origin'], $withoutTrash['trashed'], $withoutTrash['former_folder_name'], $withoutTrash['public_name']);

        self::assertSame($beforeTrash, $withoutTrash, 'The upgrade changes no existing media facts or release grant.');
        self::assertSame('älter żółć ', $row['search_text']);
        self::assertSame('älter', $row['name_sort']);
        self::assertSame([], json_decode($row['caption'], true, flags: JSON_THROW_ON_ERROR));

        foreach (['uploaded_at', 'upload_operation'] as $field) {
            self::assertNull($row[$field]);
        }
        self::assertSame(7, $row['version']);
        self::assertSame('[{"url":"/media/legacy/8.webp"}]', $row['variants']);
        self::assertSame('legacy-key', $row['asset_key']);
        self::assertTrue($db->createSchemaManager()->introspectTableByUnquotedName('media_asset')->hasIndex('uniq_media_asset_key'));
        $table = $db->createSchemaManager()->introspectTableByUnquotedName('media_asset');
        self::assertTrue($db->createSchemaManager()->createComparator()->compareTables($table, $expected)->isEmpty());
        self::assertCount(1, $table->getForeignKeys());
        self::assertSame('folder', $row['folder_id']);
        self::assertNotSame(IndexType::UNIQUE, $table->getIndex('idx_media_hash')->getType());
        self::assertSame(IndexType::UNIQUE, $table->getIndex('uniq_media_upload_operation')->getType());
        self::assertSame([], $db->fetchAllAssociative('PRAGMA foreign_key_check'));
        self::assertSame('ok', $db->fetchOne('PRAGMA integrity_check'));
        $db->close();
    }

    public function testLegacyBackfillOnTheSelectedEnginePreservesTitlesUrlsKeysAndUnknownMetadata(): void
    {
        self::bootKernel();
        // DDL must run outside DAMA's transaction, including on MariaDB where it commits implicitly.
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_asset'));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_folder'));
        $this->commitSettings($db, 50);
        $metadata = true;
        $folders = true;
        $id = '019a58ab-cdef-7000-8000-abcdefabcdef';

        try {
            $this->migrate($db, '20261107000200', false);
            $folders = false;
            $this->migrate($db, '20261107000100', false);
            $metadata = false;
            $db->insert('media_asset', ['id' => $id, 'kind' => 'image', 'asset_key' => 'legacy-key', 'title' => '{"en":"Älter","pl":"ŻÓŁĆ"}', 'alt' => '{}', 'status' => 'ready', 'width' => 8, 'height' => 8, 'variants' => '[{"url":"/media/legacy/8.webp"}]', 'version' => 7, 'hash' => str_repeat('a', 64)]);
            $this->migrate($db, '20261107000100', true);
            $metadata = true;
            $this->migrate($db, '20261107000200', true);
            $folders = true;
            $row = $db->fetchAssociative('SELECT * FROM media_asset WHERE id = ?', [$id]);
            self::assertIsArray($row);
            self::assertSame('älter żółć ', $row['search_text']);
            self::assertSame('älter', $row['name_sort']);
            self::assertSame(['en' => 'Älter', 'pl' => 'ŻÓŁĆ'], json_decode($row['title'], true, flags: JSON_THROW_ON_ERROR));
            self::assertSame([['url' => '/media/legacy/8.webp']], json_decode($row['variants'], true, flags: JSON_THROW_ON_ERROR));
            self::assertSame(7, (int) $row['version']);
            self::assertSame('legacy-key', $row['asset_key']);

            foreach (['filename', 'original_bytes', 'mime', 'uploaded_at', 'folder_id'] as $field) {
                self::assertNull($row[$field]);
            }
        } finally {
            if (!$metadata) {
                $this->migrate($db, '20261107000100', true);
            }

            if (!$folders) {
                $this->migrate($db, '20261107000200', true);
            }
            $db->delete('media_asset', ['id' => $id]);
            $db->delete('settings', ['id' => 1]);
            $db->close();
        }
    }

    /**
     * The column `public_name` on the selected engine (#2596), so on MariaDB and PostgreSQL in the compatibility runs.
     * The upgrade names nothing: a medium that is public keeps the address it has, whatever its texts say.
     */
    public function testTheUpgradeAddsTheColumnAndNamesNoMedium(): void
    {
        self::bootKernel();
        // DDL must run outside DAMA's transaction, including on MariaDB where it commits implicitly.
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_asset'));
        $this->commitSettings($db, 50);
        $named = true;
        $hash = str_repeat('a', 64);
        $base = ['kind' => 'image', 'alt' => '{}', 'title' => '{}', 'caption' => '{}', 'status' => 'ready', 'width' => 8, 'height' => 8, 'variants' => '[{"url":"/media/x/v1-' . $hash . '/8.webp","width":8}]', 'version' => 7, 'hash' => $hash, 'search_text' => '', 'name_sort' => '', 'released_profile' => 'v1-' . $hash, 'released_variants' => '[]', 'release_revision' => 3];
        $rows = [
            // As an upload writes it: title and alt text are the words of the file name.
            'as-uploaded' => ['title' => '{"en":"Kündigung Müller 2026"}', 'alt' => '{"en":"Kündigung Müller 2026"}', 'filename' => 'Kündigung_Müller_2026.jpg'],
            'written'     => ['title' => '{"en":"Summer party"}', 'alt' => '{"en":"Our team in the garden"}', 'asset_key' => 'team', 'filename' => 'IMG_2231.jpg'],
            'document'    => ['kind' => 'document', 'title' => '{"en":"Price list 2026"}', 'filename' => 'Preisliste-2026.pdf', 'released_profile' => 'd1-' . $hash],
            'private'     => ['title' => '{"en":"A private draft"}', 'released_profile' => null, 'released_variants' => null],
        ];

        try {
            $this->migrate($db, '20261222210000', false);
            $named = false;
            // A second run finds no column and does nothing.
            $this->migrate($db, '20261222210000', false);
            self::assertFalse($db->createSchemaManager()->introspectTableByUnquotedName('media_asset')->hasColumn('public_name'));

            foreach ($rows as $id => $row) {
                $db->insert('media_asset', ['id' => $id] + $row + $base + ['trashed' => false], ['trashed' => \Doctrine\DBAL\ParameterType::BOOLEAN]);
            }
            $before = $db->fetchAllAssociativeIndexed('SELECT * FROM media_asset ORDER BY id');
            $this->migrate($db, '20261222210000', true);
            $named = true;
            $after = $db->fetchAllAssociativeIndexed('SELECT * FROM media_asset ORDER BY id');
            self::assertCount(\count($rows), $after);

            foreach ($after as $id => $row) {
                self::assertNull($row['public_name'], 'No medium is named by the upgrade: ' . $id);
                unset($row['public_name']);
                self::assertSame($before[$id], $row, 'The upgrade changes no row.');
            }

            // MariaDB commits the new column at once. A run that is repeated finds it and keeps every name given since.
            $db->update('media_asset', ['public_name' => 'chosen-by-an-editor'], ['id' => 'written']);
            $this->migrate($db, '20261222210000', true);
            self::assertEquals(['as-uploaded' => null, 'document' => null, 'private' => null, 'written' => 'chosen-by-an-editor'], array_map(static fn (array $row): mixed => $row['public_name'], $db->fetchAllAssociativeIndexed('SELECT id, public_name FROM media_asset ORDER BY id')));
        } finally {
            if (!$named) {
                $this->migrate($db, '20261222210000', true);
            }
            $db->executeStatement('DELETE FROM media_asset');
            $db->delete('settings', ['id' => 1]);
            $db->close();
        }
    }

    public function testOriginRoundTripOnSelectedEngine(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_asset'));
        $version = '20261228213300';

        try {
            $this->migrate($db, $version, false);
            self::assertFalse($db->createSchemaManager()->introspectTableByUnquotedName('media_asset')->hasColumn('origin'));
            $db->insert('media_asset', ['id' => 'legacy', 'kind' => 'image', 'alt' => '{}', 'title' => '{}', 'caption' => '{}', 'status' => 'processing', 'width' => 0, 'height' => 0, 'variants' => '[]', 'version' => 7, 'hash' => str_repeat('a', 64), 'search_text' => '', 'name_sort' => '', 'release_revision' => 0]);
            $before = $db->fetchAssociative('SELECT * FROM media_asset');
            $this->migrate($db, $version, true);
            self::assertNull($db->fetchOne('SELECT origin FROM media_asset'));
            $db->update('media_asset', ['origin' => 'project_gallery'], ['id' => 'legacy']);
            $this->migrate($db, $version, true);
            self::assertSame('project_gallery', $db->fetchOne('SELECT origin FROM media_asset'));
            $this->migrate($db, $version, false);
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM media_asset'));
        } finally {
            $this->migrate($db, $version, true);
            $db->delete('media_asset', ['id' => 'legacy']);
            $db->close();
        }
    }

    private function migrate(Connection $db, string $version, bool $up): void
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\\Core\\Version' . $version))->getMigration()::class;
        $migration = new $class($db, new NullLogger());
        $schema = $db->createSchemaManager()->introspectSchema();
        $up ? $migration->up($schema) : $migration->down($schema);

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }
    }
}
