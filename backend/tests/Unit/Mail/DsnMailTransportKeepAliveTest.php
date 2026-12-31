<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Infrastructure\Transport\DsnMailTransportFactory;
use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\EventDispatcher\EventDispatcher;
use Symfony\Component\Mailer\Transport\Smtp\SmtpTransport;

/**
 * #1798: the worker keeps one SMTP connection per process, and servers close an idle session after 30 seconds or more.
 * Symfony checks the connection only after 100 idle seconds, so the first message after a pause was written to a closed
 * connection and counted as a rejection (reason smtp_0). The long-lived transports are checked after a few seconds.
 */
#[Group('critical')]
final class DsnMailTransportKeepAliveTest extends TestCase
{
    public function testTheEnvironmentTransportAndTheSinkAreCheckedBeforeAMessageAfterAShortPause(): void
    {
        $mail = new MailConfiguration('smtp://smtp.example.org:587', 'site@example.org', '', '', 300);
        $factory = new DsnMailTransportFactory($mail, new EventDispatcher(), new NullLogger(), 'smtp://127.0.0.1:19351');

        foreach ([$factory->transport(), $factory->sink()] as $transport) {
            self::assertInstanceOf(SmtpTransport::class, $transport);
            self::assertSame(DsnMailTransportFactory::PING_AFTER_SECONDS, new \ReflectionProperty(SmtpTransport::class, 'pingThreshold')->getValue($transport));
        }
        self::assertLessThan(30, DsnMailTransportFactory::PING_AFTER_SECONDS);
    }
}
