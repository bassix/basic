<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailboxRequirements;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** The command line tries the time limit for real. Of the PHP of the web server it only knows what that one noted itself. */
final readonly class ImapRequirements implements MailboxRequirements
{
    /** Every function that filing in Sent and reading returned mails and answers call, in our classes and in the library. */
    public const array WORKER = [
        'imap_alerts', 'imap_append', 'imap_body', 'imap_check', 'imap_close', 'imap_errors', 'imap_fetch_overview', 'imap_fetchbody',
        'imap_fetchheader', 'imap_fetchstructure', 'imap_getmailboxes', 'imap_num_msg', 'imap_open', 'imap_ping', 'imap_reopen',
        'imap_rfc822_parse_headers', 'imap_search', 'imap_status', 'imap_timeout', 'imap_uid', 'pcntl_signal', 'pcntl_signal_dispatch',
        'pcntl_signal_get_handler',
        'array_any', 'array_filter', 'array_find', 'array_reverse', 'array_slice', 'array_unique', 'array_values', 'base64_decode', 'bin2hex', 'count',
        'ctype_digit', 'explode', 'feof', 'fread', 'function_exists', 'getenv', 'getmypid', 'hash', 'hrtime', 'html_entity_decode', 'iconv',
        'iconv_mime_decode', 'implode', 'in_array', 'intdiv', 'is_array', 'is_executable', 'is_int', 'is_object', 'is_resource', 'is_string', 'json_encode',
        'ksort', 'max', 'mb_check_encoding', 'mb_convert_encoding', 'mb_scrub', 'mb_strcut', 'mb_substr', 'min', 'preg_match',
        'preg_match_all', 'preg_replace', 'preg_replace_callback', 'proc_close', 'proc_get_status', 'proc_open', 'proc_terminate', 'quoted_printable_decode', 'random_bytes',
        'rawurldecode', 'round', 'rtrim', 'sort', 'str_contains', 'str_starts_with', 'stream_select', 'stream_set_blocking', 'strip_tags',
        'strlen', 'strpos', 'strtolower', 'substr', 'trim', 'usort',
    ];

    private const string KEY = 'mail.imap.web';

    private const int KNOWN_SECONDS = 2_592_000;

    public function __construct(private BlockedCall $limit, #[Autowire(service: 'app.cache.scheduler')] private CacheItemPoolInterface $cache, private Clock $clock, private string $sapi = \PHP_SAPI)
    {
    }

    public function missingHere(): array
    {
        $missing = ImapFunctions::missing(array_values(array_unique([...self::WORKER, ...ImapFolderSession::NEEDS])));

        try {
            $this->limit->limited(1, static fn (): bool => true);
        } catch (MailServerNotReached $notReached) {
            $missing = [...$missing, ...$notReached->missing];
        }

        return array_values(array_unique($missing));
    }

    /** @phpstan-impure */
    public function lastInWeb(): ?array
    {
        $known = $this->cache->getItem(self::KEY)->get();

        return \is_array($known) && \is_int($known[0] ?? null) && \is_array($known[1] ?? null)
            ? ['at' => new \DateTimeImmutable('@' . $known[0]), 'missing' => array_values(array_filter($known[1], \is_string(...)))] : null;
    }

    /**
     * Only a web request says something about the PHP of the web server. Provisioning runs the same check on the command line.
     *
     * @param list<string> $missing
     */
    public function noteWeb(array $missing): void
    {
        if ('cli' === $this->sapi) {
            return;
        }
        $this->cache->save($this->cache->getItem(self::KEY)->set([$this->clock->now()->getTimestamp(), $missing])->expiresAfter(self::KNOWN_SECONDS));
    }
}
