<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared\AntiSpam;

use App\Tests\Support\ProbeKernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Process\Process;

/**
 * Concurrency of the shared limiter (R-95-12, R-95-62 "parallel requests do not exceed the limits"): four PHP processes,
 * each with its own database connection like php-fpm workers or hosts, consume the `contact_ip` limiter for one key at
 * the same time; together they get exactly the limit, the rest is refused, and no read or write fails.
 */
#[Group('critical')]
#[Group('serial')]
final class ParallelLimiterTest extends KernelTestCase
{
    private const int PROCESSES = 4;

    private const int ATTEMPTS_EACH = 3;

    public function testCompetingProcessesShareOneBudgetAndNeverExceedIt(): void
    {
        self::bootKernel();
        $key = 'parallel-' . bin2hex(random_bytes(8));
        $projectDir = \dirname(__DIR__, 4);
        $processes = [];

        try {
            for ($i = 0; $i < self::PROCESSES; ++$i) {
                $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/limiter-hammer.php', $key, (string) self::ATTEMPTS_EACH], $projectDir, timeout: 120);
                $process->start();
                $processes[] = $process;
            }

            $totals = ['accepted' => 0, 'limited' => 0, 'errors' => 0];

            foreach ($processes as $process) {
                $process->wait();
                self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
                $counts = json_decode($process->getOutput(), true, 512, \JSON_THROW_ON_ERROR);
                self::assertIsArray($counts);

                foreach ($totals as $name => $total) {
                    self::assertIsInt($counts[$name]);
                    $totals[$name] = $total + $counts[$name];
                }
            }

            self::assertSame(['accepted' => 5, 'limited' => self::PROCESSES * self::ATTEMPTS_EACH - 5, 'errors' => 0], $totals);
        } finally {
            // The processes committed on their own connections, outside the test transaction: remove the shared state.
            $connection = self::getContainer()->get(Connection::class);
            self::assertInstanceOf(Connection::class, $connection);
            DriverManager::getConnection($connection->getParams())->delete('rate_limit_states', ['id' => sha1('contact_ip-' . $key)]);
        }
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }
}
