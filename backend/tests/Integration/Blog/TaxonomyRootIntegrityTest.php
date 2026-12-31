<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\TaxonomyRoots;
use App\Core\Blog\Domain\Term;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Shared\Domain\TreeRootCatalog;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Version\Version;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

#[Group('serial')]
final class TaxonomyRootIntegrityTest extends KernelTestCase
{
    public function testMappingAndRefusedDowngradePreserveTheWholeCatalog(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $manager = $db->createSchemaManager();
        $schema = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(TreeRoot::class), $em->getClassMetadata(TreeRootCatalog::class)]);

        foreach (['tree_root', 'tree_root_catalog'] as $table) {
            self::assertTrue($manager->createComparator()->compareTables($manager->introspectTableByUnquotedName($table), $schema->getTable($table))->isEmpty(), $table);
        }
        $roots = self::getContainer()->get(TaxonomyRoots::class);
        $roots->save(null, ['revision' => $roots->catalog()['revision'], 'labels' => ['en' => 'Downgrade fixture']]);
        $before = $db->fetchAllAssociative('SELECT * FROM tree_root ORDER BY tree_key');
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version('DoctrineMigrations\\Core\\Version20261109110000'))->getMigration()::class;
        $migration = new $class($db, new NullLogger());

        try {
            $migration->down($manager->introspectSchema());
            self::fail('An older application cannot safely operate custom roots.');
        } catch (AbortMigration $error) {
            self::assertStringContainsString('Custom roots exist', $error->getMessage());
        }
        self::assertSame([], $migration->getSql(), 'Refusal precedes every DDL statement.');
        self::assertSame($before, $db->fetchAllAssociative('SELECT * FROM tree_root ORDER BY tree_key'));
    }

    public function testIndependentProcessesCannotDeleteARootAndLeaveAConcurrentFirstChild(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $project = dirname(__DIR__, 3);
        $script = $project . '/tests/Support/taxonomy-root-race.php';
        $initialized = false !== $db->fetchOne('SELECT id FROM fixture_load WHERE id = ?', [Term::INITIALIZED]);
        $revision = (int) $db->fetchOne('SELECT revision FROM tree_root_catalog WHERE consumer = ?', [TaxonomyRoots::CONSUMER]);
        $seed = new Process([PHP_BINARY, $script, 'seed'], $project, timeout: 20);
        $seed->run();
        self::assertSame(0, $seed->getExitCode(), $seed->getErrorOutput());
        $preview = json_decode($seed->getOutput(), true, flags: JSON_THROW_ON_ERROR);
        $key = $preview['key'];
        $results = [];
        $processes = [];

        try {
            $start = (string) (microtime(true) + 1);

            foreach (['remove', 'insert'] as $mode) {
                $process = new Process([PHP_BINARY, $script, $mode, $start, $seed->getOutput()], $project, timeout: 20);
                $process->start();
                $processes[$mode] = $process;
            }

            foreach ($processes as $mode => $process) {
                $process->wait();
                self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
                $results[$mode] = $process->getOutput();
            }
            self::assertContains($results, [['remove' => 'removed', 'insert' => 'not_found'], ['remove' => 'in_use', 'insert' => 'created']]);
            $remaining = 'created' === $results['insert'] ? 1 : 0;
            self::assertSame($remaining, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$key]));
            self::assertSame($remaining, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_root WHERE tree_key = ?', [$key]));
            self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_key WHERE tree_key = ?', [$key]), 'Technical identity and revision history remain reserved.');
        } finally {
            foreach ($db->fetchFirstColumn('SELECT id FROM tree_node WHERE tree_key = ?', [$key]) as $id) {
                $db->executeStatement('DELETE FROM blog_term_translation WHERE term_id = ?', [$id]);
                $db->delete('blog_term', ['id' => $id]);
            }
            $db->delete('tree_node', ['tree_key' => $key]);
            $db->delete('tree_root', ['tree_key' => $key]);
            $db->delete('tree_key', ['tree_key' => $key]);
            $db->update('tree_root_catalog', ['revision' => $revision], ['consumer' => TaxonomyRoots::CONSUMER]);

            if (!$initialized) {
                $db->delete('fixture_load', ['id' => Term::INITIALIZED]);
            }
            $db->close();
        }
    }
}
