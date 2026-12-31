<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\DoctrineMediaFolders;
use App\Core\Media\Infrastructure\FolderLookup;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Trees;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\AbstractLogger;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Current-schema initialization and bounded read contracts run unchanged on all three engines. */
final class MediaFolderReadsTest extends KernelTestCase
{
    public function testTwentyPathsAndAssetRowsDoNotCauseAnAncestorQueryCascade(): void
    {
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $folders = $container->get(DoctrineMediaFolders::class);
        $parent = null;
        $path = [];

        foreach (['First', 'Second', 'Third'] as $name) {
            $row = $folders->change(null, ['name' => $name, 'parentId' => $parent]);
            self::assertIsArray($row);
            $path[] = $row['id'];
            $parent = $row['id'];
        }

        for ($i = 0; $i < 20; ++$i) {
            $row = $folders->change(null, ['name' => sprintf('Match %02d', $i), 'parentId' => $parent]);
            self::assertIsArray($row);
            $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'read-' . $i));
            $asset->folder = $em->find(MediaFolder::class, $row['id']);
            $em->persist($asset);
        }
        $em->flush();
        $logger = new class() extends AbstractLogger {
            public int $queries = 0;

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (isset($context['sql'])) {
                    ++$this->queries;
                }
            }
        };
        $base = $em->getConnection();
        $db = new Connection($base->getParams(), new Middleware($logger)->wrap($base->getDriver()));
        $counted = new EntityManager($db, $em->getConfiguration());
        $storage = $container->getParameter('app.media_dir');
        $reads = new DoctrineMediaFolders($counted, new MediaWriteLock($storage), new FolderLookup($counted), $container->get(Clock::class), $container->get(Trees::class), StorageRecords::at($counted, $storage));
        $assets = new DoctrineMediaAdmin($counted, new MediaWriteLock($storage), [], $storage, new NullLogger(), StorageRecords::at($counted, $storage), \App\Tests\Support\MediaNames::plain());

        foreach ([fn (): array => $reads->read(null, $parent), fn (): array => $reads->read(null, 'root', 'Match', 'all')] as $read) {
            $logger->queries = 0;
            $page = $read();
            self::assertCount(20, $page['items']);
            self::assertSame(5, $logger->queries, 'Page paths are one bounded query, independent of result count and depth.');

            foreach ($page['items'] as $item) {
                self::assertSame([...$path, $item['id']], array_column($item['breadcrumbs'], 'id'));
            }
        }
        $logger->queries = 0;
        self::assertSame($path, array_column($reads->read($parent)['breadcrumbs'], 'id'));
        self::assertSame(5, $logger->queries);
        $logger->queries = 0;
        $page = $assets->read(null, '', 1, 20, false, 'date', 'desc', $parent, 'subtree');
        self::assertCount(20, $page['items']);
        self::assertSame(7, $logger->queries, 'Five page queries plus the two structural-revision fence reads.');

        foreach ($page['items'] as $item) {
            self::assertSame([...$path, $item['folderId']], array_column($item['folderPath'], 'id'));
        }
    }

    public function testCurrentFolderInitializationPreservesIdentitiesAssetsGrantsAndOtherTrees(): void
    {
        $container = self::getContainer();
        $em = $container->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $root = new MediaFolder(Uuid::v7()->toRfc4122(), null, 'Current root', new \DateTimeImmutable());
        $child = new MediaFolder(Uuid::v7()->toRfc4122(), $root, 'Current child', new \DateTimeImmutable());
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'preserved original'));
        $asset->folder = $child;
        $asset->title = ['en' => 'Preserved title', 'de' => 'Erhaltener Titel'];
        $asset->addVariant(640, 480, 123);
        $asset->markReady();
        $asset->alt = ['en' => 'Preserved alt'];
        $asset->decideRelease([['name' => '640', 'mime' => 'image/webp', 'width' => 640, 'height' => 480, 'bytes' => 123, 'checksum' => str_repeat('b', 64)]], ['actor' => 'synthetic operator']);

        foreach ([$root, $child, $asset] as $entity) {
            $em->persist($entity);
        }
        $em->flush();
        $trees = $container->get(Trees::class);
        $trees->insertChild('test:independent-media', Uuid::v7()->toRfc4122());
        $before = ['folders' => $db->fetchAllAssociative('SELECT * FROM media_folder ORDER BY id'), 'assets' => $db->fetchAllAssociative('SELECT * FROM media_asset ORDER BY id'), 'other' => $db->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key <> ? ORDER BY id', [MediaFolder::TREE])];
        $factory = $container->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\\Core\\Version20261110044500'))->getMigration()::class;

        foreach (['down', 'up'] as $direction) {
            $migration = new $class($db, new NullLogger());
            $schema = $db->createSchemaManager()->introspectSchema();
            'up' === $direction ? $migration->up($schema) : $migration->down($schema);

            foreach ($migration->getSql() as $query) {
                $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            }
            self::assertSame($before['folders'], $db->fetchAllAssociative('SELECT * FROM media_folder ORDER BY id'));
            self::assertSame($before['assets'], $db->fetchAllAssociative('SELECT * FROM media_asset ORDER BY id'));
            self::assertSame($before['other'], $db->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key <> ? ORDER BY id', [MediaFolder::TREE]));
        }
        self::assertSame([], $trees->check(MediaFolder::TREE));
        self::assertSame([$root->id, $child->id], array_column(new FolderLookup($em)->breadcrumbs($child), 'id'));
    }
}
