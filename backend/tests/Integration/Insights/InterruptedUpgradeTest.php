<?php

declare(strict_types=1);

namespace App\Tests\Integration\Insights;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Exception\ProcessSignaledException;
use Symfony\Component\Process\Process;

/** Exercise loss of the database connection, outside the test transaction. */
#[Group('serial')]
final class InterruptedUpgradeTest extends KernelTestCase
{
    public function testKilledUpgradeCanBeRepeatedWithoutCountingThePathTwice(): void
    {
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $project = dirname(__DIR__, 3);
        $script = $project . '/tests/Support/insights-upgrade.php';
        $day = '2031-03-01';
        $original = '/en/profile/name%40example.invalid';
        $rows = static fn (): array => $db->fetchAllKeyValue('SELECT bucket, hits FROM insights_daily WHERE day = ? AND metric = ?', [$day, 'page']);
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM insights_daily'));
        $db->insert('insights_daily', ['day' => $day, 'metric' => 'page', 'bucket' => $original, 'hits' => 3]);

        try {
            $process = new Process([PHP_BINARY, $script, 'interrupt'], $project, timeout: 20);

            try {
                $process->run();
                self::fail('The update did not stop between the addition and deletion.');
            } catch (ProcessSignaledException $error) {
                self::assertSame(SIGKILL, $error->getProcess()->getTermSignal());
            }
            self::assertSame('added', $process->getOutput());
            self::assertSame([$original => 3], array_map(intval(...), $rows()));

            $retry = new Process([PHP_BINARY, $script, 'retry'], $project, timeout: 20);
            self::assertSame(0, $retry->run());
            self::assertSame(['/en/profile/:token' => 3], array_map(intval(...), $rows()));
        } finally {
            $db->executeStatement('DELETE FROM insights_daily WHERE day = ? AND metric = ? AND bucket IN (?, ?)', [$day, 'page', $original, '/en/profile/:token']);
            $db->close();
        }
    }
}
