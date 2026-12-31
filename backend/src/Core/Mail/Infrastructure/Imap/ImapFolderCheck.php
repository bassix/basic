<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\MailboxRequirements;
use App\Core\Shared\Infrastructure\PhpCommandLine;

/**
 * Lists the folders of a mailbox for a web request (#3124). The PHP of a web server often lacks pcntl, without which a wait for
 * the mail server has no limit there (`BlockedCall`). So the session runs in a command line process of its own
 * (`imap-folders.php`), and this one ends it from outside at a fixed time, whatever it waits for. A person waits for the answer,
 * so even a server that was silent a moment ago is asked.
 *
 * The access data go through standard input, never through an argument, the environment, a file or a log. What the process
 * says besides its answer is not looked at.
 */
final readonly class ImapFolderCheck
{
    /** Every function that the web request calls for this, here and in `PhpCommandLine`. */
    public const array NEEDS = [
        'proc_open', 'proc_terminate', 'proc_close', 'stream_select', 'stream_set_blocking', 'array_any', 'array_filter', 'array_key_exists', 'array_map', 'array_unique', 'array_values',
        'base64_decode', 'bin2hex', 'end', 'explode', 'fclose', 'feof', 'fread', 'function_exists', 'fwrite', 'getenv', 'hrtime', 'in_array', 'intdiv', 'is_array', 'is_executable', 'is_resource',
        'is_string', 'json_decode', 'pack', 'preg_match', 'preg_match_all', 'preg_quote', 'random_bytes', 'serialize', 'str_starts_with', 'strlen', 'strpos', 'substr',
    ];

    private const int MAX_LINE_BYTES = 2_000_000;

    /**
     * @param int $openSeconds until the server accepts the connection, and until it answers one command
     * @param int $seconds     for everything
     */
    public function __construct(private ImapConnection $connection, private ?MailServerState $state = null, private ?ImapRequirements $requirements = null, private PhpCommandLine $php = new PhpCommandLine(), private int $openSeconds = 5, private int $seconds = 12)
    {
    }

    /**
     * @return list<string>
     *
     * @throws MailServerNotReached when the mailbox was not opened
     * @throws ImapFailure          when the server refused or the session broke
     */
    public function folders(MailAccount $account): array
    {
        $access = $this->connection->access($account);
        $missing = ImapFunctions::missing(self::NEEDS);
        [$said, $lacking] = [] === $missing ? $this->ask($access) : [[], []];
        $answer = end($said);

        if ([] !== $lacking) {
            $missing = array_map(static fn (string $name): string => \in_array($name, ImapFolderSession::NEEDS, true) ? $name . MailboxRequirements::COMMAND_LINE : $name, ImapFunctions::named(ImapFolderSession::NEEDS, $lacking));
        } elseif (false === $answer && [] === $missing) {
            // It did not even say that it runs: no such program, another version, or no vendor folder.
            $missing = ['php'];
        }
        $this->requirements?->noteWeb($missing);

        if ([] !== $missing || false === $answer) {
            throw new MailServerNotReached(MailServerNotReached::NO_TIME_LIMIT, missing: $missing);
        }
        $answered = true === ($answer['answered'] ?? null) || array_any($said, static fn (array $line): bool => \array_key_exists('opened', $line));

        if ($answered) {
            $this->state?->answered($account);
        } elseif (true === ($answer['silent'] ?? true)) {
            $this->state?->silent($account);

            throw new MailServerNotReached(MailServerNotReached::SILENT);
        }

        if (!\is_array($answer['folders'] ?? null)) {
            throw new ImapFailure($answered);
        }

        return array_values(array_filter($answer['folders'], \is_string(...)));
    }

    /** @return array{list<array<mixed>>, list<string>} what the process said in time, line by line, and the functions it lacks */
    private function ask(#[\SensitiveParameter] ImapAccess $access): array
    {
        // Not the file /dev/null: PHP asks open_basedir for a file, and hosting often limits that to the website.
        $nothing = ['null'];
        $word = bin2hex(random_bytes(8));
        $process = @proc_open($this->php->command('-d', 'memory_limit=128M', '-d', 'imap.enable_insecure_rsh=0', __DIR__ . '/imap-folders.php', $word), [['pipe', 'r'], ['pipe', 'w'], $nothing], $pipes, null, PhpCommandLine::environment());

        if (!\is_resource($process)) {
            return [[], []];
        }

        try {
            $job = serialize([$access, $this->openSeconds, $this->seconds]);
            $output = $this->talk($pipes[0], $pipes[1], pack('N', \strlen($job)) . $job);
        } finally {
            // The end of its input also ends the process that watches over the session.
            fclose($pipes[0]);
            fclose($pipes[1]);
            proc_terminate($process, 9);
            proc_close($process);
        }

        // Only whole lines with the word are its own; a module that greets on its start is not listened to.
        preg_match_all('/^' . preg_quote(ImapFolderSession::MARK . $word, '/') . ':([A-Za-z0-9+\/=]*)\n/m', $output, $lines);
        $lacking = 1 === preg_match('/^' . preg_quote(ImapFolderSession::MISSING . $word, '/') . '((?: [a-z0-9_]+)+)\n/m', $output, $names) ? explode(' ', substr($names[1], 1)) : [];

        return [array_values(array_filter(array_map(static fn (string $line): mixed => json_decode((string) base64_decode($line, true), true), $lines[1]), \is_array(...))), $lacking];
    }

    /**
     * Hands over the job and listens, both within the one limit: neither a process that does not read nor one that does not
     * answer can hold the web request. The input stays open afterwards, because its end is the sign that this request is gone.
     *
     * @param resource $input
     * @param resource $output
     */
    private function talk($input, $output, #[\SensitiveParameter] string $job): string
    {
        $until = hrtime(true) + $this->seconds * 1_000_000_000;
        $said = '';
        stream_set_blocking($input, false);
        stream_set_blocking($output, false);

        while (!feof($output) && \strlen($said) < self::MAX_LINE_BYTES && ($left = intdiv($until - hrtime(true), 1000)) > 0) {
            $read = [$output];
            $write = '' === $job ? [] : [$input];
            $none = null;

            // A signal ends the wait early; the next round goes on until the time is over.
            if ((int) @stream_select($read, $write, $none, intdiv($left, 1_000_000), $left % 1_000_000) < 1) {
                continue;
            }

            if ([] !== $write) {
                // Nobody reads any more: the end of its output tells the rest.
                $written = @fwrite($input, $job);
                $job = false === $written ? '' : substr($job, $written);
            }
            // Without news this is empty at once.
            $said .= (string) fread($output, 65536);
        }

        return $said;
    }
}
