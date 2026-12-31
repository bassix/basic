<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

/** An IMAP session that failed. It says only what kind of failure it was; texts of the provider never leave the adapter. */
final class ImapFailure extends \RuntimeException
{
    /**
     * The lines with which the extension reports a failure to connect. Every other line of a failure repeats or judges what
     * the server said, so the server has answered: a refused login, a certificate for another name, no STARTTLS.
     */
    private const string NOT_CONNECTED = '~^(?:TLS/SSL failure for|(?:\[CLOSED\] )?IMAP connection|Connection failed to|Can\'t connect to|No such host as|Unable to create)~';

    public function __construct(public readonly bool $answered = false)
    {
        parent::__construct('IMAP operation failed.');
    }

    /** @param list<string> $lines what the extension reported while it opened the session */
    public static function of(array $lines): self
    {
        return new self(array_any($lines, static fn (string $line): bool => 1 !== preg_match(self::NOT_CONNECTED, $line)));
    }
}
