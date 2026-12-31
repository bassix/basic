<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use Ddeboer\Imap\Exception\ResourceCheckFailureException;
use Ddeboer\Imap\MailboxInterface;
use Ddeboer\Imap\Server;

/** The work of the process that `ImapFolderCheck` starts. It lives in `imap-folders.php` and nowhere else. */
final class ImapFolderSession
{
    /** Before every line of its own, with the word that it got for this one start. */
    public const string MARK = 'imap-folders:';

    /** Then the word and the names of functions, with a space before each. */
    public const string MISSING = 'missing ';

    /** Every function that this process calls, here, in `ImapFailure` and in the library. */
    public const array NEEDS = [
        'imap_open', 'imap_check', 'imap_getmailboxes', 'imap_close', 'imap_timeout', 'imap_errors', 'imap_alerts', 'pcntl_fork', 'posix_kill', 'posix_getppid',
        'array_any', 'array_filter', 'array_map', 'array_unique', 'array_values', 'base64_encode', 'fclose', 'fread', 'function_exists', 'fwrite', 'getmypid', 'hrtime', 'in_array',
        'is_array', 'is_int', 'json_encode', 'preg_match', 'preg_match_all', 'str_starts_with', 'stream_get_contents', 'stream_select', 'strpos', 'substr', 'unpack', 'unserialize',
    ];

    /**
     * @param resource $input
     * @param resource $output
     * @param string   $word   comes back before every answer, because a program around PHP or a module can write there as well
     */
    public static function serve($input, $output, string $word): void
    {
        $missing = '';

        foreach (self::NEEDS as $function) {
            if (!\function_exists($function)) {
                $missing .= ' ' . $function;
            }
        }

        if ('' !== $missing) {
            // In plain words, because what is missing may be what the answers below are made with.
            echo "\n", self::MISSING, $word, $missing, "\n";

            return;
        }
        $say = static function (array $answer) use ($output, $word): void {
            // Base64 keeps folder names whole, whatever bytes a server put into them.
            fwrite($output, "\n" . self::MARK . $word . ':' . base64_encode(json_encode($answer, JSON_THROW_ON_ERROR|JSON_INVALID_UTF8_SUBSTITUTE)) . "\n");
        };
        $length = unpack('N', (string) stream_get_contents($input, 4));
        $job = unserialize((string) stream_get_contents($input, (int) ($length[1] ?? 0)), ['allowed_classes' => [ImapAccess::class]]);

        if (!\is_array($job) || !($job[0] ?? null) instanceof ImapAccess || !\is_int($job[1] ?? null) || !\is_int($job[2] ?? null)) {
            return;
        }
        [$access, $openSeconds, $seconds] = $job;

        if (!self::guarded($input, $output, $seconds + 1)) {
            echo "\n", self::MISSING, $word, " pcntl_fork\n";

            return;
        }
        // The process runs; until a word about the server follows, the server is silent.
        $say(['silent' => true]);

        foreach ([IMAP_OPENTIMEOUT, IMAP_READTIMEOUT, IMAP_WRITETIMEOUT, IMAP_CLOSETIMEOUT] as $timeout) {
            imap_timeout($timeout, $openSeconds);
        }
        $started = hrtime(true);

        try {
            $connection = new Server($access->host, $access->port, $access->flags, ['DISABLE_AUTHENTICATOR' => 'GSSAPI'], retries: 0)->authenticate($access->username, $access->password);
            $say(['opened' => true]);
            $say(['folders' => array_values(array_map(static fn (MailboxInterface $mailbox): string => $mailbox->getName(), $connection->getMailboxes()))]);
            @$connection->close();
        } catch (\Throwable $failure) {
            // The library lists what the extension reported, one line for each: "- Connection failed to ...". Nothing of it leaves this process.
            preg_match_all('/^- (.+)$/m', $failure->getMessage(), $lines);
            $answered = $failure instanceof ResourceCheckFailureException || ImapFailure::of($lines[1])->answered;
            $say(['answered' => $answered, 'silent' => !$answered && [] !== $lines[1] && hrtime(true) - $started >= $openSeconds * 1_000_000_000]);
        } finally {
            imap_errors();
            imap_alerts();
        }
    }

    /**
     * Ends this process at once when the web request that started it is gone, whoever killed that, and in any case after
     * the given time. Only another process can do that: an alarm of its own is lost inside the extension. The web request
     * holds the other end of the standard input until it is done, so its end is the sign.
     *
     * @param resource $input
     * @param resource $output
     */
    private static function guarded($input, $output, int $seconds): bool
    {
        $session = (int) getmypid();
        $guard = pcntl_fork();

        if (0 !== $guard) {
            fclose($input);

            return $guard > 0;
        }
        fclose($output);
        $end = hrtime(true) + $seconds * 1_000_000_000;

        while (posix_getppid() === $session) {
            $read = [$input];
            $none = null;

            if ((@stream_select($read, $none, $none, 1) > 0 && '' === (string) fread($input, 1)) || hrtime(true) > $end) {
                // As long as it is still the parent, the number cannot belong to another process.
                if (posix_getppid() === $session) {
                    posix_kill($session, 9);
                }

                break;
            }
        }

        exit;
    }
}
