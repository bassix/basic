<?php

declare(strict_types=1);

namespace App\Tests\Unit\Content;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class PublicationPerformanceDestinationTest extends TestCase
{
    /** @return iterable<string,array{string}> */
    public static function overrides(): iterable
    {
        yield 'query overrides database path' => ['path'];

        yield 'query overrides selected driver' => ['driver'];
    }

    #[DataProvider('overrides')]
    public function testResolvedUrlOverridesAreRejectedBeforeMigrationBootstrap(string $override): void
    {
        $backend = dirname(__DIR__, 3);
        $name = 'basic_n3_perf_' . bin2hex(random_bytes(8));
        $generated = $backend . '/var/' . $name . '.sqlite';
        $handle = fopen($generated, 'x');
        self::assertIsResource($handle);
        fclose($handle);
        $canary = tempnam($backend . '/var', 'performance-source-canary-');
        self::assertIsString($canary);
        file_put_contents($canary, 'NEVER-MIGRATE-THIS-EXISTING-SOURCE');
        $digest = hash_file('sha256', $canary);

        try {
            $query = http_build_query([$override => 'path' === $override ? $canary : 'pdo_pgsql']);
            $process = new Process([PHP_BINARY, 'tests/Performance/publication-fixture.php', 'prepare', $name], $backend, ['DB' => 'sqlite', 'DATABASE_URL' => 'sqlite:///' . $generated . '?' . $query, 'APP_ENV' => 'test']);
            self::assertSame(1, $process->run());
            self::assertStringContainsString('Generated performance destination rejected:', $process->getErrorOutput());
            self::assertSame('', $process->getOutput());
            self::assertSame($digest, hash_file('sha256', $canary));
        } finally {
            unlink($generated);
            unlink($canary);
        }
    }
}
