<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\PageRoutes;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Process\Process;

#[Group('serial')]
final class PageRouteConcurrencyTest extends KernelTestCase
{
    /** @return iterable<string, array{string}> */
    public static function coordinationFailures(): iterable
    {
        yield 'no shared advisory store' => ['absent'];

        yield 'database lease lost while writer remains alive' => ['lost'];
    }

    #[SkipDatabaseRollback]
    #[DataProvider('coordinationFailures')]
    public function testCrossRootWritesRemainAtomicWhenAdvisoryCoordinationFails(string $mode): void
    {
        self::bootKernel();
        $db = self::getContainer()->get(Connection::class);
        $roots = self::getContainer()->get(NavigationRoots::class);
        $routes = self::getContainer()->get(PageRoutes::class);
        $directory = sys_get_temp_dir() . '/page-route-race-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($directory);
        $keys = [];
        $processes = [];
        $catalogRevision = $roots->catalog()['revision'];

        try {
            foreach (['A', 'B'] as $label) {
                $before = $roots->catalog();
                $roots->save(null, ['revision' => $before['revision'], 'labels' => ['en' => 'Route race ' . $label]]);
                $key = array_first(array_diff(array_column($roots->catalog()['items'], 'key'), array_column($before['items'], 'key')));
                self::assertIsString($key);
                $keys[] = $key;
            }
            $slug = 'race-' . bin2hex(random_bytes(6));
            $body = ['revision' => 1, 'routesRevision' => $routes->revision(), 'kind' => 'listing', 'labels' => ['en' => 'Concurrent route'], 'visible' => true, 'newTab' => false, 'page' => ['slugs' => ['en' => ['slug' => $slug, 'automatic' => false]], 'published' => false, 'listing' => 'news']];
            file_put_contents($directory . '/input.json', json_encode(['roots' => $keys, 'body' => $body], JSON_THROW_ON_ERROR));
            $project = dirname(__DIR__, 3);

            foreach ([0, 1] as $index) {
                $process = new Process([PHP_BINARY, $project . '/tests/Support/page-route-race.php', $directory, (string) $index, $mode], $project, timeout: 15);
                $process->start();
                $processes[] = $process;
                $this->waitFor($directory . '/entered-' . $index, $process);

                if (0 === $index && 'lost' === $mode) {
                    $contender = new LockFactory(new DoctrineDbalStore($db, gcProbability: 0))->createLock('managed-page-routes', 900);
                    self::assertFalse($contender->acquire(), 'The real DB store serializes separate processes until the injected loss.');
                    self::assertSame(1, $db->delete('lock_keys', ['key_id' => 'managed-page-routes']), 'The first process remains alive after its actual DB lease is removed.');
                }
            }
            touch($directory . '/start');
            // The durable guard permits only one writer to reach projection; without it both server transactions can.
            $until = hrtime(true) + 500_000_000;

            while ((!is_file($directory . '/projected-0') || !is_file($directory . '/projected-1')) && hrtime(true) < $until) {
                usleep(1000);
            }
            touch($directory . '/commit');
            $results = [];

            foreach ($processes as $process) {
                $process->wait();
                self::assertSame(0, $process->getExitCode(), $process->getErrorOutput());
                $results[] = json_decode($process->getOutput(), true, flags: JSON_THROW_ON_ERROR);
            }
            $statuses = array_column($results, 'status');
            sort($statuses);
            self::assertSame([200, 409], $statuses, json_encode($results, JSON_THROW_ON_ERROR));
            $winner = 200 === $results[0]['status'] ? 0 : 1;
            $loser = 1 - $winner;
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$keys[$loser]]));
            self::assertSame(1, (int) $db->fetchOne('SELECT revision FROM tree_key WHERE tree_key = ?', [$keys[$loser]]), 'The losing tree keeps its original revision.');
            self::assertSame(1, (int) $db->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$keys[$winner]]));
            self::assertSame(1, count(array_filter($routes->paths(), static fn (array $paths): bool => ($paths['en'] ?? null) === $slug)));
        } finally {
            touch($directory . '/start');
            touch($directory . '/commit');

            foreach ($processes as $process) {
                $process->wait();
            }

            foreach ($keys as $key) {
                foreach ($db->fetchFirstColumn('SELECT id FROM tree_node WHERE tree_key = ?', [$key]) as $id) {
                    $db->delete('managed_page', ['owner_id' => $id]);
                    $db->delete('navigation_entry', ['id' => $id]);
                }
                $db->delete('tree_node', ['tree_key' => $key]);
                $db->delete('tree_key', ['tree_key' => $key]);
                $db->delete('tree_root', ['tree_key' => $key]);
            }
            $db->update('tree_root_catalog', ['revision' => $catalogRevision], ['consumer' => NavigationRoots::CONSUMER]);
            new Filesystem()->remove($directory);
        }
    }

    private function waitFor(string $path, Process $process): void
    {
        $until = hrtime(true) + 5_000_000_000;

        while (!is_file($path)) {
            if (!$process->isRunning()) {
                self::fail($process->getErrorOutput());
            }

            if (hrtime(true) >= $until) {
                self::fail('The independent writer did not reach its coordination barrier.');
            }
            usleep(1000);
        }
    }
}
