<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use App\Core\Shared\Domain\MailAddress;
use Symfony\Component\Mailer\Transport;
use Symfony\Component\Mailer\Transport\Dsn;

/**
 * Mail transport and address roles from the environment (R-95-50, R-95-54). Every rule names only the variable in its
 * message, never a value: the DSN carries credentials. `bounceAddress` and `publicReplyAddress` stay empty when the
 * environment leaves them empty; OperatorMailRouting resolves "empty = from" after the operator's own addresses.
 */
final readonly class MailConfiguration
{
    /** Mirrors the parameter app.messenger_redeliver_timeout (services.yaml); the container passes the real value. */
    public const int DEFAULT_REDELIVER_TIMEOUT = 3600;

    /** SMTP only: sendmail would bypass the SMTP start check of the worker and turn start failures into uncertain outcomes (R-95-51). */
    private const array SCHEMES = ['smtp', 'smtps'];

    public function __construct(
        public string $dsn,
        public string $fromAddress,
        public string $bounceAddress,
        public string $publicReplyAddress,
        public int $claimTimeout,
        public int $redeliverTimeout = self::DEFAULT_REDELIVER_TIMEOUT,
    ) {
    }

    /**
     * @param array<string, mixed> $env              MAILER_DSN, MAIL_FROM_ADDRESS, MAIL_BOUNCE_ADDRESS, MAIL_PUBLIC_REPLY_ADDRESS, MAIL_CLAIM_TIMEOUT
     * @param int                  $redeliverTimeout seconds after which the Doctrine transport redelivers a claimed message (R-95-51)
     *
     * @throws \InvalidArgumentException naming the variable; in prod an empty or null:// DSN is refused, elsewhere it is allowed
     */
    public static function fromEnvironment(array $env, string $environment, int $redeliverTimeout = self::DEFAULT_REDELIVER_TIMEOUT): self
    {
        // Values are taken as they are: trimming would hide a trailing CR or LF.
        $value = static fn (string $name): string => \is_string($env[$name] ?? null) ? $env[$name] : '';
        $dsn = $value('MAILER_DSN');
        // Schemes are case-sensitive for the Mailer's transport factories ("SMTP" is unsupported).
        $scheme = (string) strstr($dsn, ':', true);
        $sink = '' === $dsn || 'null' === $scheme;

        if (('prod' === $environment || !$sink) && !\in_array($scheme, self::SCHEMES, true)) {
            throw new \InvalidArgumentException('MAILER_DSN must be an smtp:// or smtps:// DSN' . ('prod' === $environment ? ' (empty and null:// are refused in prod).' : '.'));
        }

        if ('' !== $dsn) {
            self::assertTransportDsn($dsn);
        }

        $from = $value('MAIL_FROM_ADDRESS');

        if (!self::isAddress($from)) {
            throw new \InvalidArgumentException('MAIL_FROM_ADDRESS must be a single e-mail address without CR or LF.');
        }

        foreach (['MAIL_BOUNCE_ADDRESS', 'MAIL_PUBLIC_REPLY_ADDRESS'] as $name) {
            if ('' !== $value($name) && !self::isAddress($value($name))) {
                throw new \InvalidArgumentException($name . ' must be empty or a single e-mail address without CR or LF.');
            }
        }
        $timeout = $value('MAIL_CLAIM_TIMEOUT');

        if (!ctype_digit($timeout) || 0 === (int) $timeout) {
            throw new \InvalidArgumentException('MAIL_CLAIM_TIMEOUT must be a positive number of seconds.');
        }

        if ((int) $timeout >= $redeliverTimeout) {
            throw new \InvalidArgumentException(\sprintf('MAIL_CLAIM_TIMEOUT must stay below the Messenger redelivery timeout of %d s, otherwise a message is redelivered while its claim is still valid.', $redeliverTimeout));
        }

        return new self($dsn, $from, $value('MAIL_BOUNCE_ADDRESS'), $value('MAIL_PUBLIC_REPLY_ADDRESS'), (int) $timeout, $redeliverTimeout);
    }

    /** The transport scheme is the only part of the DSN that may be printed. */
    public function scheme(): string
    {
        return (string) strstr($this->dsn, ':', true);
    }

    public static function isAddress(string $address): bool
    {
        return MailAddress::isValid($address);
    }

    /**
     * Builds the transport exactly as the Mailer would (without connecting or sending) and checks the port range. Any
     * failure, whatever its class or message (factories echo options such as a sendmail command), becomes one fixed
     * message that never repeats the value.
     */
    private static function assertTransportDsn(string $dsn): void
    {
        try {
            Transport::fromDsn($dsn);
            $parsed = Dsn::fromString($dsn);
        } catch (\Throwable) {
            throw new \InvalidArgumentException('MAILER_DSN is not a DSN the Mailer accepts (scheme://[user:password@]host[:port][?options]).');
        }
        $port = $parsed->getPort();

        if ('' === $parsed->getHost() || (null !== $port && ($port < 1 || $port > 65535))) {
            throw new \InvalidArgumentException('MAILER_DSN must name a host and, if given, a port between 1 and 65535.');
        }
    }
}
