<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\NavigationRoots;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

#[Group('serial')]
final class NavigationRootIntegrityTest extends KernelTestCase
{
    public function testIndependentProcessesCannotRemoveARootAndLeaveItsConcurrentFirstEntry(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $project = dirname(__DIR__, 3);
        $script = $project . '/tests/Support/navigation-root-race.php';
        $revision = (int) $db->fetchOne('SELECT revision FROM tree_root_catalog WHERE consumer = ?', [NavigationRoots::CONSUMER]);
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
            self::assertContains($results, [['remove' => 'removed', 'insert' => 'not_found'], ['remove' => 'version_conflict', 'insert' => 'created']]);
            $remaining = 'created' === $results['insert'] ? 1 : 0;
            self::assertSame($remaining, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$key]));
            self::assertSame($remaining, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_root WHERE tree_key = ?', [$key]));
            self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_key WHERE tree_key = ?', [$key]), 'Technical identity and revision history remain reserved.');
        } finally {
            foreach ($db->fetchFirstColumn('SELECT id FROM tree_node WHERE tree_key = ?', [$key]) as $id) {
                $db->delete('navigation_entry', ['id' => $id]);
            }
            $db->delete('tree_node', ['tree_key' => $key]);
            $db->delete('tree_root', ['tree_key' => $key]);
            $db->delete('tree_key', ['tree_key' => $key]);
            $db->update('tree_root_catalog', ['revision' => $revision], ['consumer' => NavigationRoots::CONSUMER]);

            $db->close();
        }
    }
}
