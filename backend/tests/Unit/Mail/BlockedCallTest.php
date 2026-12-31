<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

/** Without a working time limit a mailbox is not opened at all (#2630). The worker of each case is a PHP process of its own. */
#[Group('critical')]
#[Group('serial')]
final class BlockedCallTest extends TestCase
{
    /** Never called, refused twice for the same safe reason, one line in the log, no second process started. */
    private const string TWO_CALLS = <<<'PHP'
        require $argv[1];
        $log = new class() extends Psr\Log\AbstractLogger {
            public int $lines = 0;
            public function log($level, string|Stringable $message, array $context = []): void { ++$this->lines; }
        };
        $limit = new App\Core\Mail\Infrastructure\Imap\BlockedCall($log, new App\Core\Shared\Infrastructure\PhpCommandLine($argv[2]));
        $calls = 0;
        foreach ([1, 2] as $try) {
            try {
                $limit->limited(1, static function () use (&$calls): void { ++$calls; });
            } catch (App\Core\Mail\Application\MailServerNotReached $notReached) {
                $reasons[] = $notReached->reason . ': ' . implode(',', $notReached->missing);
            }
        }
        echo json_encode([$calls, $reasons ?? [], $log->lines]);
        PHP;

    private const string ONE_LONG_CALL = <<<'PHP'
        require $argv[1];
        new App\Core\Mail\Infrastructure\Imap\BlockedCall(php: new App\Core\Shared\Infrastructure\PhpCommandLine($argv[2]))->limited(1, static function (): void {
            echo "called\n";
            for ($i = 0; $i < 300; ++$i) { usleep(100000); }
        });
        PHP;

    /** A PHP that writes down its process number, so that a test can see whether a second process started and whether it is gone. */
    private string $php;

    protected function setUp(): void
    {
        $this->php = (string) tempnam(sys_get_temp_dir(), 'php-');
        file_put_contents($this->php, "#!/bin/sh\necho \$\$ >> \"\$0.started\"\nexec '" . PHP_BINARY . "' \"\$@\"\n");
        chmod($this->php, 0o700);
    }

    protected function tearDown(): void
    {
        @unlink($this->php);
        @unlink($this->php . '.started');
    }

    /** @param string|null $lacks what the answer names as missing; null when the limit works */
    #[TestWith(['', null, null], 'the limit works')]
    #[TestWith(['', null, null, true], 'the limit works where PHP may only open the files of the website')]
    #[TestWith(['pcntl_signal', null, 'pcntl_signal'], 'no pcntl')]
    #[TestWith(['proc_open', null, 'proc_open'], 'a second process cannot be started')]
    #[TestWith(['proc_terminate', null, 'proc_terminate'], 'a second process cannot be ended')]
    #[TestWith(['proc_close', null, 'proc_close'], 'a second process cannot be closed')]
    #[TestWith(['', '/nonexistent/php', 'php'], 'the second process does not start')]
    #[TestWith(['', '/usr/bin/true', 'php'], 'the second process ends at once')]
    #[TestWith(['', '/bin/cat', 'php'], 'the second process is something else')]
    public function testNothingIsCalledWithoutAWorkingLimit(string $missing, ?string $php, ?string $lacks, bool $closedIn = false): void
    {
        [$worker, $output] = $this->worker(self::TWO_CALLS, $php ?? $this->php, $missing, $closedIn);
        $answer = stream_get_contents($output);
        proc_close($worker);
        $started = $this->started();

        $reason = 'mail_time_limit_unavailable: ' . $lacks;
        self::assertSame(null === $lacks ? [2, [], 0, 2] : [0, [$reason, $reason], 1, 0], [...json_decode((string) $answer, true, flags: JSON_THROW_ON_ERROR), \count($started)]);
        self::assertSame([], array_filter($started, $this->runs(...)));
    }

    /**
     * Issue 3124: posix can be a module that only the configuration loads, and a configuration can make PHP talk on its start.
     *
     * @param array{int, list<string>, int} $expected calls, reasons, lines in the log
     */
    #[TestWith(['case " $* " in *" -n "*) set -- -d disable_functions=posix_kill,posix_getppid "$@";; esac', [2, [], 0]], 'posix comes with the configuration')]
    #[TestWith(['set -- -d disable_functions=posix_kill,posix_getppid "$@"', [0, ['mail_time_limit_unavailable: posix', 'mail_time_limit_unavailable: posix'], 1]], 'no posix at all')]
    #[TestWith(['set -- -d disable_functions=usleep "$@"', [0, ['mail_time_limit_unavailable: usleep', 'mail_time_limit_unavailable: usleep'], 1]], 'the second process cannot wait')]
    #[TestWith(['printf "\nWarning: Module posix is already loaded in Unknown on line 0\nnot ready\n"; echo "Warning" >&2', [2, [], 0]], 'warnings on the start')]
    #[TestWith(['echo ready; exit 0', [0, ['mail_time_limit_unavailable: php', 'mail_time_limit_unavailable: php'], 1]], 'a program that says ready and ends')]
    #[TestWith(['echo ready; set -- -d disable_functions=posix_kill,posix_getppid "$@"', [0, ['mail_time_limit_unavailable: posix', 'mail_time_limit_unavailable: posix'], 1]], 'ready before PHP says what it lacks')]
    #[TestWith(['while [ "$1" != "--" ]; do shift; done; (sleep 1; echo "ready $5") & exit 0', [0, ['mail_time_limit_unavailable: php', 'mail_time_limit_unavailable: php'], 1]], 'it knows the word and has ended when the call would begin')]
    #[TestWith(['exec yes', [0, ['mail_time_limit_unavailable: php', 'mail_time_limit_unavailable: php'], 1]], 'a program that never stops talking')]
    public function testTheConfigurationOfPhpDecidesNotItsNoise(string $before, array $expected): void
    {
        file_put_contents($this->php, "#!/bin/sh\nPHP='" . PHP_BINARY . "'\n{$before}\nexec \"\$PHP\" \"\$@\"\n");
        [$worker, $output] = $this->worker(self::TWO_CALLS, $this->php);
        $answer = stream_get_contents($output);
        proc_close($worker);

        self::assertSame($expected, json_decode((string) $answer, true, flags: JSON_THROW_ON_ERROR));
    }

    public function testTheSecondProcessEndsByItselfWhenTheWorkerIsKilled(): void
    {
        [$worker, $output] = $this->worker(self::ONE_LONG_CALL, $this->php);
        self::assertSame("called\n", fgets($output));
        $started = $this->started();
        self::assertCount(1, $started);
        self::assertTrue($this->runs($started[0]));

        proc_terminate($worker, SIGKILL);
        proc_close($worker);

        for ($wait = 0; $wait < 150 && $this->runs($started[0]); ++$wait) {
            usleep(100_000);
        }
        self::assertFalse($this->runs($started[0]));
    }

    /** @return array{resource, resource} the process and its output */
    private function worker(string $program, string $php, string $missing = '', bool $closedIn = false): array
    {
        $process = proc_open([PHP_BINARY, '-d', 'disable_functions=' . $missing, '-d', 'open_basedir=' . ($closedIn ? \dirname(__DIR__, 3) : ''), '-r', $program, '--', __DIR__ . '/../../../vendor/autoload.php', $php], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        self::assertIsResource($process);

        return [$process, $pipes[1]];
    }

    /** @return list<int> */
    private function started(): array
    {
        return array_map(intval(...), is_file($this->php . '.started') ? (array) file($this->php . '.started') : []);
    }

    /** @phpstan-impure the process may end between two questions */
    private function runs(int $process): bool
    {
        // A container without an init process keeps the entry of an ended orphan (state Z).
        $state = @file_get_contents('/proc/' . $process . '/stat');

        return posix_kill($process, 0) && (false === $state || !str_contains($state, ') Z '));
    }
}
