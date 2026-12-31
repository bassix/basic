<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * The mailbox was not opened. Nothing was read or changed there, with one exception: `$filed` says that the server took a
 * Sent copy and could not be asked afterwards where it put it.
 */
final class MailServerNotReached extends \RuntimeException
{
    /** The server did not answer in time, or it did not a moment ago and is left alone. */
    public const string SILENT = 'mail_server_silent';

    /** This installation cannot limit the wait, so the server was not asked at all. */
    public const string NO_TIME_LIMIT = 'mail_time_limit_unavailable';

    /** The IMAP library offers TLS 1.0 only after STARTTLS, which OpenSSL refuses. */
    public const string STARTTLS_UNSUPPORTED = 'mail_starttls_unsupported';

    /**
     * @param self::SILENT|self::NO_TIME_LIMIT|self::STARTTLS_UNSUPPORTED $reason  safe for logs, records and screens
     * @param list<string>                                                $missing with NO_TIME_LIMIT: names of PHP functions or extensions, or `php` when the command line PHP cannot be started
     */
    public function __construct(public readonly string $reason, public readonly bool $filed = false, public readonly array $missing = [])
    {
        parent::__construct('The mailbox was not opened: ' . $reason);
    }
}
