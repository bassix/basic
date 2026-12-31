<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Shared\Infrastructure\PhpCommandLine;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;

/**
 * Ends a call into the IMAP extension that waits for ever. The extension has a limit for connecting and for reading, but
 * none for the TLS handshake, and PHP itself cannot stop a C function. A signal can: it interrupts the waiting read, the
 * extension reports a failed handshake, and the process goes on. Whatever else happens at that moment repeats its read.
 *
 * The signal comes from a second process, and again and again, because the extension connects anew after the first one.
 * That process has to report first. Without it the call does not happen: there is no way back to a call without a limit.
 * Killing the worker instead (an alarm without a handler) would lose the job in work, and the kernel keeps that signal
 * from the first process of a container, which the worker is.
 */
final class BlockedCall
{
    /** Everything that starting, guarding and ending the second process takes. A server may switch off each of them alone. */
    public const array NEEDS = [
        'pcntl_signal', 'pcntl_signal_get_handler', 'pcntl_signal_dispatch', 'proc_open', 'proc_terminate', 'proc_close', 'proc_get_status', 'stream_select', 'stream_set_blocking',
        'array_filter', 'array_unique', 'array_values', 'bin2hex', 'explode', 'feof', 'fread', 'function_exists', 'getenv', 'getmypid', 'hrtime', 'implode', 'in_array',
        'is_executable', 'is_resource', 'is_string', 'preg_match', 'random_bytes', 'str_starts_with', 'strlen', 'strpos', 'substr',
    ];

    /**
     * The second process: shows that it can signal its parent, waits, then sends SIGALRM (14) twice a second. It ends by
     * itself half a second after its parent, and in any case after its number of signals.
     *
     * The configuration can switch off a function, and after "ready" nobody would notice its end. So it checks first every
     * function that it calls (`WATCH_NEEDS`), and they come as its last arguments. Behind its report stands the word that it got
     * for this one start, because a program around PHP or a module can say "ready" as well.
     */
    private const string WATCH = <<<'PHP'
        [$seconds, $parent, $signals, $word, $missing] = [(int) $argv[1], (int) $argv[2], (int) $argv[3], $argv[4], ''];
        foreach ($argv as $at => $function) {
            if ($at > 4 && !function_exists($function)) { $missing .= " $function"; }
        }
        if ('' !== $missing) { echo "\nmissing $word$missing\n"; exit(1); }
        if (posix_getppid() !== $parent || !posix_kill($parent, 0)) { exit(1); }
        echo "\nready $word\n";
        for ($half = 1; $half < 2 * $seconds + $signals; ++$half) {
            usleep(500000);
            if (posix_getppid() !== $parent) { exit; }
            if ($half >= 2 * $seconds) { posix_kill($parent, 14); }
        }
        PHP;

    private const array WATCH_NEEDS = ['posix_kill', 'posix_getppid', 'usleep'];

    /** One minute. A broken handshake is over with the first or the second signal, and every other wait has a limit of its own. */
    private const int SIGNALS = 120;

    /** An overloaded machine starts a process late; milliseconds are the rule. */
    private const int START_SECONDS = 10;

    /** Enough for the warnings of every module, and an end for a program that never stops talking. */
    private const int MAX_REPORT = 65536;

    private bool $reported = false;

    public function __construct(private readonly LoggerInterface $logger = new NullLogger(), private readonly PhpCommandLine $php = new PhpCommandLine())
    {
    }

    /** @template T
     * @param \Closure(): T $call
     *
     * @return T
     *
     * @throws MailServerNotReached when the limit is not available; the call did not happen then
     */
    public function limited(int $seconds, \Closure $call): mixed
    {
        $missing = ImapFunctions::missing(self::NEEDS);

        if ([] !== $missing) {
            throw $this->unavailable($missing);
        }
        $handler = pcntl_signal_get_handler(SIGALRM);
        // A handler that does nothing, and no restart of the interrupted read: that is the whole effect.
        pcntl_signal(SIGALRM, static function (): void {}, false);
        // Not the file /dev/null: PHP asks open_basedir for a file (ImapFolderCheck).
        $nothing = ['null'];
        $word = bin2hex(random_bytes(8));
        $watch = false;

        try {
            $watch = @proc_open($this->php->command('-r', self::WATCH, '--', (string) $seconds, (string) getmypid(), (string) self::SIGNALS, $word, ...self::WATCH_NEEDS), [$nothing, ['pipe', 'w'], $nothing], $pipes, null, PhpCommandLine::environment());
            $report = \is_resource($watch) ? $this->report($pipes[1], $word) : '';

            if ('ready' !== $report) {
                throw $this->unavailable('' === $report ? ['php'] : ImapFunctions::named(self::WATCH_NEEDS, explode(' ', $report)));
            }

            // Whoever said it, only a process that is still there can end the call.
            if (!\is_resource($watch) || !proc_get_status($watch)['running']) {
                throw $this->unavailable(['php']);
            }

            return $call();
        } finally {
            // Closing waits for its end, so no further signal can come.
            if (\is_resource($watch)) {
                proc_terminate($watch, SIGKILL);
                proc_close($watch);
            }
            // A signal still in the queue belongs to this handler as well.
            pcntl_signal_dispatch();
            pcntl_signal(SIGALRM, $handler);
        }
    }

    /**
     * The word of the second process, whatever the configuration of PHP or a module says before it.
     *
     * @param resource $pipe
     *
     * @return string `ready`, the functions it lacks with a space between them, or nothing when it ended or the time is over
     */
    private function report($pipe, string $word): string
    {
        $until = hrtime(true) + self::START_SECONDS * 1_000_000_000;
        $said = '';
        stream_set_blocking($pipe, false);

        while (!feof($pipe) && \strlen($said) < self::MAX_REPORT && hrtime(true) < $until) {
            $read = [$pipe];
            $none = null;

            // A signal for the worker ends this wait early; it goes on until the time is over.
            if (1 === @stream_select($read, $none, $none, 0, 200_000)) {
                $said .= (string) fread($pipe, 8192);
            }

            if (1 === preg_match('/^(?:(ready) ' . $word . '|missing ' . $word . ' ((?:' . implode('|', self::WATCH_NEEDS) . '| )+))\n/m', $said, $told)) {
                return $told[2] ?? $told[1];
            }
        }

        return '';
    }

    /**
     * Once for each process: the import asks every minute, and the reason does not change.
     *
     * @param list<string> $missing
     */
    private function unavailable(array $missing): MailServerNotReached
    {
        if (!$this->reported) {
            $this->reported = true;
            $this->logger->error('Mailboxes stay closed: the time limit for opening them is not available on this server. PHP needs the extensions pcntl and posix and the functions proc_open, proc_terminate and proc_close, and must be able to start the command line PHP (PHP_CLI_PATH).', ['code' => MailServerNotReached::NO_TIME_LIMIT, 'missing' => implode(', ', $missing)]);
        }

        return new MailServerNotReached(MailServerNotReached::NO_TIME_LIMIT, missing: $missing);
    }
}
