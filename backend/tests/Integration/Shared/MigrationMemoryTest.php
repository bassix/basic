<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Process\Process;

#[Group('critical')]
#[Group('serial')]
final class MigrationMemoryTest extends TestCase
{
    /** What PHP allows on the command line where nobody raised it, as on many shared hosts. */
    private const int LIMIT_MIB = 128;

    /** Above one of them this test is red, so that a new module cannot use up what a project needs for its own services. */
    private const int MAX_IN_USE_MIB = 112;

    /** What PHP has taken from the system for it. The limit counts this one. */
    private const int MAX_ALLOCATED_MIB = 120;

    private string $cache;

    protected function setUp(): void
    {
        $this->cache = sys_get_temp_dir() . '/migration-memory-' . bin2hex(random_bytes(8));
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->cache);
    }

    /** What the first start of a project does: build the container without any cache, then run every migration. */
    #[TestWith(['dev', '1'])]
    #[TestWith(['prod', '0'])]
    public function testTheWholeFreshChainFitsBelowTheDefaultCliMemoryLimit(string $environment, string $debug): void
    {
        $output = $this->migrate([
            'APP_ENV'       => $environment,
            'APP_DEBUG'     => $debug,
            'APP_CACHE_DIR' => $this->cache,
            'APP_BUILD_DIR' => $this->cache,
        ]);
        self::assertNotEmpty(glob($this->cache . '/' . $environment . '/*.php'), 'The container was built in this run.');
        [$used, $allocated] = [$this->mib('MIGRATION_PEAK_BYTES', $output), $this->mib('MIGRATION_PEAK_ALLOCATED_BYTES', $output)];
        $room = \sprintf('%s: %.1f MiB in use (red at %d), %.1f allocated (red at %d), %.1f left before PHP stops at %d.', $environment, $used, self::MAX_IN_USE_MIB, $allocated, self::MAX_ALLOCATED_MIB, self::LIMIT_MIB - $allocated, self::LIMIT_MIB);
        fwrite(\STDERR, "\nMemory of a first start, " . $room . "\n");
        $help = $room . ' What takes it: docs/quality-tooling.md, "Memory of a container build".';

        self::assertLessThan(self::MAX_IN_USE_MIB, $used, $help);
        self::assertLessThan(self::MAX_ALLOCATED_MIB, $allocated, $help);
    }

    /** The chain with debug in the environment of the tests, with the cache they share: it keeps the dump that `dev` has given up. */
    public function testTheChainFitsInTheEnvironmentOfTheTestsToo(): void
    {
        $output = $this->migrate(['APP_ENV' => 'test', 'APP_DEBUG' => '1']);

        self::assertLessThan(self::MAX_IN_USE_MIB, $this->mib('MIGRATION_PEAK_BYTES', $output), $output);
    }

    /** @param array<string, string> $environment */
    private function migrate(array $environment): string
    {
        $process = new Process([
            \PHP_BINARY,
            '-d',
            'memory_limit=' . self::LIMIT_MIB . 'M',
            '-d',
            'auto_prepend_file=tests/Support/migration-peak.php',
            'bin/console',
            'doctrine:migrations:migrate',
            '--no-interaction',
        ], \dirname(__DIR__, 3), $environment + ['DB' => 'sqlite', 'DATABASE_URL' => 'sqlite:///:memory:']);
        $process->setTimeout(null);
        $process->run();
        $output = $process->getOutput() . $process->getErrorOutput();

        self::assertSame(0, $process->getExitCode(), $output);
        self::assertStringContainsString('Successfully migrated to version:', $output);

        return $output;
    }

    private function mib(string $name, string $output): float
    {
        self::assertSame(1, preg_match('/^' . $name . '=(\d+)$/m', $output, $matches), $output);

        return (int) ($matches[1] ?? 0) / 1024 / 1024;
    }
}
