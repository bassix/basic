<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Media\Domain\MediaFolder;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeStructure;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/** Separate committed connections exercise the same races on SQLite and the test:compat server engines. */
#[Group('serial')]
final class ParallelFoldersTest extends KernelTestCase
{
    public function testConcurrentEquivalentNamesCreateOneRootAndOneNestedSibling(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM media_folder'));

        try {
            $this->race(null);
            self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM media_folder'));
            $parent = $db->fetchOne('SELECT id FROM media_folder');
            self::assertIsString($parent);
            $this->race($parent);
            self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM media_folder WHERE parent_id = ?', [$parent]));
            self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM media_folder'));
            $nodes = array_map(static fn (array $row): TreePosition => new TreePosition($row['id'], $row['parent_id'], (int) $row['sort_order'], (int) $row['lft'], (int) $row['rgt'], (int) $row['depth']), $db->fetchAllAssociative('SELECT * FROM tree_node WHERE tree_key = ?', [MediaFolder::TREE]));
            self::assertCount(2, $nodes);
            self::assertSame([], new TreeStructure($nodes)->violations());
        } finally {
            $db->executeStatement('UPDATE tree_node SET parent_id = NULL WHERE tree_key = ?', [MediaFolder::TREE]);
            $db->executeStatement('DELETE FROM tree_node WHERE tree_key = ?', [MediaFolder::TREE]);
            $db->executeStatement('DELETE FROM media_folder WHERE parent_id IS NOT NULL');
            $db->executeStatement('DELETE FROM media_folder');
            $db->close();
        }
    }

    private function race(?string $parent): void
    {
        $project = dirname(__DIR__, 3);
        $start = (string) (microtime(true) + 1);
        $processes = [];

        foreach (['Grüße', ' GRÜẞE ', 'grüße'] as $name) {
            $process = new Process([PHP_BINARY, $project . '/tests/Support/folder-hammer.php', $start, $name, $parent ?? ''], $project, timeout: 20);
            $process->start();
            $processes[] = $process;
        }
        $results = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
            $results[] = $process->getOutput();
        }
        sort($results);
        self::assertSame(['conflict', 'conflict', 'created'], $results);
    }
}
