<?php

declare(strict_types=1);

namespace App\Tests\Integration\Content;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PagePaths;
use App\Core\Content\Infrastructure\Persistence\DbalPagePaths;
use App\Core\Content\Infrastructure\Persistence\PageWriteScope;
use App\Core\Content\Infrastructure\Persistence\PublishedTypes;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\StructureEntries;
use App\Tests\Support\ContentV4Kernel;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Process\Process;

#[Group('content-v4')]
#[Group('serial')]
final class PagePathWritersTest extends KernelTestCase
{
    public function testOnlyTheExactLocalizedStarterTopicIsReserved(): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $paths = self::getContainer()->get(PagePaths::class);
        $root = 'starter-topic';
        $db->insert('tree_key', ['tree_key' => $root, 'revision' => 0]);
        $this->insertPair($db, $root, ['about', 'team']);
        $paths->rebuild($root . '-parent');
        self::assertNotNull($paths->resolve('en', 'about/team'));
        $db->update('page_translation', ['slug' => 'modules'], ['page_id' => $root . '-child']);

        try {
            $paths->rebuild($root . '-child');
            self::fail('An English Page cannot take the Modules topic address.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'translations.en.slug', 'code' => 'reserved']], $error->violations);
        }
        self::assertNull($paths->resolve('en', 'about/modules'));
    }

    #[SkipDatabaseRollback]
    public function testParentAndChildRenamesSerializeBeforeReadingInheritedPaths(): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $root = 'n2-race-' . bin2hex(random_bytes(6));
        $directory = sys_get_temp_dir() . '/' . $root;
        new Filesystem()->mkdir($directory);
        $processes = [];
        $db->insert('tree_key', ['tree_key' => $root, 'revision' => 0]);

        try {
            $this->insertPair($db, $root, ['parent', 'child']);
            self::getContainer()->get(PagePaths::class)->rebuild($root . '-parent');

            foreach (['parent', 'child'] as $index => $name) {
                $process = new Process([PHP_BINARY, dirname(__DIR__, 2) . '/Support/content-path-race.php', $directory, (string) $index, $root, $root . '-' . $name, $name . '-renamed'], dirname(__DIR__, 3), timeout: 15);
                $process->start();
                $processes[] = $process;
                $this->waitFor($directory . (0 === $index ? '/entered-0' : '/attempt-1'), $process);
            }
            usleep(100_000);
            self::assertFileDoesNotExist($directory . '/entered-1', 'The second subtree writer cannot read inherited paths while its ancestor write is open.');
            touch($directory . '/release');

            foreach ($processes as $process) {
                $process->wait();
                self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
                self::assertSame('committed', $process->getOutput());
            }
            self::assertSame('parent-renamed/child-renamed', $db->fetchOne('SELECT path FROM page_path WHERE page_id = ?', [$root . '-child']));
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM page_path WHERE path = ?', ['parent/child-renamed']));
        } finally {
            touch($directory . '/release');

            foreach ($processes as $process) {
                $process->wait();
            }

            foreach (['parent', 'child'] as $name) {
                $id = $root . '-' . $name;
                $db->delete('page_path', ['page_id' => $id]);
                $db->delete('page_translation', ['page_id' => $id]);
                $db->delete('page', ['id' => $id]);
                $db->delete('navigation_entry', ['id' => $id]);
            }
            $db->update('tree_node', ['parent_id' => null], ['tree_key' => $root]);
            $db->delete('tree_node', ['tree_key' => $root]);
            $db->delete('tree_key', ['tree_key' => $root]);
            new Filesystem()->remove($directory);
        }
    }

    /** @return iterable<string, array{bool}> */
    public static function orders(): iterable
    {
        yield 'group commits first' => [true];

        yield 'page commits first' => [false];
    }

    #[DataProvider('orders')]
    public function testCompetingConnectionsCannotClaimTheSameAddressAfterAStalePreflight(bool $groupFirst): void
    {
        self::bootKernel();
        // Independent, committed connections to the harness-selected engine, outside DAMA's rollback transaction.
        $selected = self::getContainer()->get(Connection::class);
        $first = DriverManager::getConnection($selected->getParams());
        $second = DriverManager::getConnection($selected->getParams());
        $key = 'n1-path-' . bin2hex(random_bytes(6));
        $pageId = $key . '-page';
        $groupId = $key . '-group';
        $managedId = $key . '-managed';

        try {
            self::assertSame($selected->getDatabasePlatform()::class, $first->getDatabasePlatform()::class);
            self::assertSame($selected->getDatabasePlatform()::class, $second->getDatabasePlatform()::class);
            $first->insert('tree_key', ['tree_key' => $key, 'revision' => 0]);

            foreach (['group', 'managed'] as $position => $type) {
                $entry = 'group' === $type ? $groupId : $managedId;
                $first->insert('tree_node', ['id' => $entry, 'tree_key' => $key, 'sort_order' => $position, 'lft' => 1 + 2 * $position, 'rgt' => 2 + 2 * $position, 'depth' => 0]);
                $first->insert('navigation_entry', ['id' => $entry, 'labels' => '{"en":"Address"}', 'target_type' => $type, 'target_value' => 'managed' === $type ? $pageId : '', 'address' => 'group' === $type ? json_encode(['enabled' => true, 'slugs' => ['en' => ['slug' => $key, 'automatic' => false]]], JSON_THROW_ON_ERROR) : null, 'visible' => true, 'new_tab' => false], ['visible' => ParameterType::BOOLEAN, 'new_tab' => ParameterType::BOOLEAN]);
            }
            $first->insert('page', ['id' => $pageId, 'node_id' => $managedId, 'type' => 'page', 'updated_at' => '2031-01-01 00:00:00']);
            $first->insert('page_translation', ['page_id' => $pageId, 'locale' => 'en', 'title' => 'Page', 'slug' => $key, 'excerpt' => '', 'seo_title' => '', 'meta_description' => '', 'search_text' => 'Page']);
            $writers = [$this->independentPaths($first), $this->independentPaths($second)];
            // Both writers saw the address free. The database key still fences the second commit.
            self::assertNull($writers[0]->resolve('en', $key));
            self::assertNull($writers[1]->resolve('en', $key));
            $writers[0]->rebuild($groupFirst ? $groupId : $pageId);

            try {
                $writers[1]->rebuild($groupFirst ? $pageId : $groupId);
                self::fail('The competing writer must receive route_collision.');
            } catch (Rejected $error) {
                self::assertSame('route_collision', $error->getMessage());
            }
            self::assertSame(1, (int) $second->fetchOne('SELECT COUNT(*) FROM page_path WHERE locale = ? AND path_key = ?', ['en', hash('sha256', $key)]));
            $stored = $this->independentPaths($second)->resolve('en', $key);
            self::assertNotNull($stored);
            self::assertSame($groupFirst ? $groupId : null, $stored->entryId);
            self::assertSame($groupFirst ? null : $pageId, $stored->pageId);
        } finally {
            $first->delete('page_path', ['locale' => 'en', 'path_key' => hash('sha256', $key)]);
            $first->delete('page_translation', ['page_id' => $pageId]);
            $first->delete('page', ['id' => $pageId]);

            foreach ([$groupId, $managedId] as $entry) {
                $first->delete('navigation_entry', ['id' => $entry]);
            }
            $first->delete('tree_node', ['tree_key' => $key]);
            $first->delete('tree_key', ['tree_key' => $key]);
            $first->close();
            $second->close();
        }
    }

    public function testRootRebuildMapsTheDatabaseUniquenessFenceAndRollsBack(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(DevelopmentPages::class)->load();
        $db = $container->get(Connection::class);
        $before = $db->fetchAllAssociative('SELECT * FROM page_path ORDER BY locale, path_key');
        $policy = self::createStub(StructureEntries::class);
        $policy->method('pathReserved')->willReturn(false);
        $policy->method('run')->willReturnCallback(static fn (string $root, callable $work): mixed => $db->transactional(static function () use ($db, $work): int|string {
            $work();

            // A real late unique failure, after replacement and before commit, must roll back every path.
            return $db->executeStatement('INSERT INTO page_path (page_id, entry_id, locale, path, path_key, current) SELECT page_id, entry_id, locale, path, path_key, current FROM page_path');
        }));
        $paths = $this->paths($db, $policy);

        try {
            $paths->rebuildRoot('nav:main');
            self::fail('The final unique fence must become route_collision.');
        } catch (Rejected $error) {
            self::assertSame('route_collision', $error->getMessage());
            self::assertInstanceOf(\Doctrine\DBAL\Exception\UniqueConstraintViolationException::class, $error->getPrevious());
        }
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM page_path ORDER BY locale, path_key'));
    }

    /** @param array<array-key, mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }

    /** @param array{string, string} $slugs */
    private function insertPair(Connection $db, string $root, array $slugs): void
    {
        foreach (['parent', 'child'] as $index => $name) {
            $id = $root . '-' . $name;
            $db->insert('tree_node', ['id' => $id, 'tree_key' => $root, 'parent_id' => 0 === $index ? null : $root . '-parent', 'sort_order' => 0, 'lft' => 1 + $index, 'rgt' => 4 - $index, 'depth' => $index]);
            $db->insert('navigation_entry', ['id' => $id, 'labels' => '{"en":"Synthetic"}', 'target_type' => 'managed', 'target_value' => $id, 'visible' => true, 'new_tab' => false], ['visible' => ParameterType::BOOLEAN, 'new_tab' => ParameterType::BOOLEAN]);
            $db->insert('page', ['id' => $id, 'node_id' => $id, 'type' => 'page', 'updated_at' => '2031-01-01 00:00:00']);
            $db->insert('page_translation', ['page_id' => $id, 'locale' => 'en', 'title' => 'Synthetic', 'slug' => $slugs[$index], 'excerpt' => '', 'seo_title' => '', 'meta_description' => '', 'search_text' => 'Synthetic']);
        }
    }

    private function independentPaths(Connection $db): DbalPagePaths
    {
        $policy = self::createStub(StructureEntries::class);
        $policy->method('pathReserved')->willReturn(false);
        // This probe isolates the final database fence; production always supplies the real tree scope.
        $policy->method('run')->willReturnCallback(static fn (string $root, callable $work): mixed => $db->transactional(static fn (): mixed => $work()));

        return $this->paths($db, $policy);
    }

    private function paths(Connection $db, StructureEntries $policy): DbalPagePaths
    {
        return new DbalPagePaths(
            $db,
            new ContentModel('v4'),
            $policy,
            new PageWriteScope($policy, $db),
            self::getContainer()->get(Clock::class),
            self::getContainer()->get(PublishedTypes::class),
        );
    }

    private function waitFor(string $path, Process $process): void
    {
        $until = hrtime(true) + 5_000_000_000;

        while (!is_file($path)) {
            if (!$process->isRunning() || hrtime(true) >= $until) {
                self::fail('The content path writer did not reach its barrier: ' . $process->getErrorOutput());
            }
            usleep(1000);
        }
    }
}
