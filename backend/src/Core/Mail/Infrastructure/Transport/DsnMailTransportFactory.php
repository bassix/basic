<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\MailTransportFactory;
use App\Core\Shared\Application\MailConfiguration;
use Psr\Log\LoggerInterface;
use Symfony\Component\Mailer\Transport;
use Symfony\Component\Mailer\Transport\Dsn;
use Symfony\Component\Mailer\Transport\Smtp\SmtpTransport;
use Symfony\Component\Mailer\Transport\TransportInterface;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * The transport of MAILER_DSN (validated by MailConfiguration), built once per worker process with the application's
 * event dispatcher, so the Mailer's message events still fire. An empty DSN (allowed outside prod) is the null sink.
 *
 * The worker lives for minutes and keeps the SMTP connection open between messages, but servers close an idle session
 * after 30 seconds (smtp4dev) to a few minutes. Symfony's own check (NOOP before a send after 100 idle seconds) comes
 * too late: the first message after a pause met the closed connection ("got empty code", reason smtp_0) and counted as
 * a rejection with a retry delay (#1798). A short threshold has the connection checked, and reopened if it is gone,
 * before the message is written; a burst of messages still reuses one connection.
 */
final class DsnMailTransportFactory implements MailTransportFactory
{
    public const int PING_AFTER_SECONDS = 5;

    private ?TransportInterface $transport = null;
    private ?TransportInterface $sink = null;

    public function __construct(private readonly MailConfiguration $mail, private readonly EventDispatcherInterface $dispatcher, private readonly LoggerInterface $logger, private readonly string $sinkDsn = 'smtp://mailer:1025')
    {
    }

    public function transport(): TransportInterface
    {
        return $this->transport ??= $this->checked(Transport::fromDsn('' === $this->mail->dsn ? 'null://null' : $this->mail->dsn, $this->dispatcher, null, $this->logger));
    }

    public function sink(): TransportInterface
    {
        try {
            if (!\in_array(Dsn::fromString($this->sinkDsn)->getScheme(), ['smtp', 'smtps'], true)) {
                throw new \InvalidArgumentException();
            }

            return $this->sink ??= $this->checked(Transport::fromDsn($this->sinkDsn, $this->dispatcher, null, $this->logger));
        } catch (\Throwable) {
            throw new \InvalidArgumentException('MAIL_SINK_DSN is not a supported test SMTP transport.');
        }
    }

    private function checked(TransportInterface $transport): TransportInterface
    {
        if ($transport instanceof SmtpTransport) {
            $transport->setPingThreshold(self::PING_AFTER_SECONDS);
        }

        return $transport;
    }
}
