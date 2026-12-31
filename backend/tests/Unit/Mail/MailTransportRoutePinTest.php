<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountUnavailable;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Transport\AccountMailTransportFactory;
use App\Core\Mail\Infrastructure\Transport\DsnMailTransportFactory;
use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\EventDispatcher\EventDispatcher;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;

#[Group('critical')]
final class MailTransportRoutePinTest extends TestCase
{
    public function testInvalidActivatedAccountRouteFailsInsteadOfFallingBackToEnvironmentSmtp(): void
    {
        $smtp = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'user', 'password' => null];
        $imap = ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null];
        $account = MailAccount::create('Mailbox', 'Sender', $smtp, $imap, new \DateTimeImmutable(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        $smtp['host'] = 'changed.example.test';
        $account->update(1, 'Mailbox', 'Sender', $smtp, $imap, new \DateTimeImmutable(), 'admin');
        $events = new EventDispatcher();
        $mail = MailConfiguration::fromEnvironment([
            'MAILER_DSN'                => 'smtp://smtp.example.test:2525',
            'MAIL_FROM_ADDRESS'         => 'sender@example.org',
            'MAIL_BOUNCE_ADDRESS'       => '',
            'MAIL_PUBLIC_REPLY_ADDRESS' => '',
            'MAIL_CLAIM_TIMEOUT'        => '120',
        ], 'prod');
        $factory = new AccountMailTransportFactory(
            new DsnMailTransportFactory($mail, $events, new NullLogger()),
            new readonly class($account) implements MailAccounts {
                public function __construct(private MailAccount $account)
                {
                }

                public function current(): MailAccount
                {
                    return $this->account;
                }

                public function save(MailAccount $account): void
                {
                }

                public function rotate(MailAccount $account): void
                {
                }
            },
            new class() implements MailCredentialVault {
                public function seal(string $plain): string
                {
                    throw new \LogicException();
                }
                public function open(string $sealed): string
                {
                    throw new \LogicException();
                }
                public function keyId(): string
                {
                    throw new \LogicException();
                }
            },
            $events,
            MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']),
        );
        $intent = MailIntent::queue('contact-notification', 'record-2', 'operator', 'operator@example.org', [], new \DateTimeImmutable(), 'active', $account->version(), $account->smtpFingerprint(), MailRoutePolicy::ACCOUNT);

        try {
            $factory->transportFor($intent);
            self::fail('An invalid activated account must never fall back to environment SMTP.');
        } catch (MailAccountUnavailable $exception) {
            self::assertSame('account_unverified', $exception->reason);
        }
    }

    public function testPersistedSinkRouteCannotBePromotedByAnEnvironmentSmtpDsn(): void
    {
        $events = new EventDispatcher();
        $mail = MailConfiguration::fromEnvironment([
            'MAILER_DSN'                => 'smtp://smtp.example.test:2525',
            'MAIL_FROM_ADDRESS'         => 'sender@example.org',
            'MAIL_BOUNCE_ADDRESS'       => '',
            'MAIL_PUBLIC_REPLY_ADDRESS' => '',
            'MAIL_CLAIM_TIMEOUT'        => '120',
        ], 'staging');
        $factory = new AccountMailTransportFactory(
            new DsnMailTransportFactory($mail, $events, new NullLogger(), 'smtp://127.0.0.1:19351'),
            new class() implements MailAccounts {
                public function current(): ?MailAccount
                {
                    return null;
                }
                public function save(MailAccount $account): void
                {
                }
                public function rotate(MailAccount $account): void
                {
                }
            },
            new class() implements MailCredentialVault {
                public function seal(string $plain): string
                {
                    throw new \LogicException();
                }
                public function open(string $sealed): string
                {
                    throw new \LogicException();
                }
                public function keyId(): string
                {
                    throw new \LogicException();
                }
            },
            $events,
            MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']),
        );
        $intent = MailIntent::queue('contact-notification', 'record-1', 'operator', 'operator@example.org', [], new \DateTimeImmutable(), null, null, null, MailRoutePolicy::SINK);

        $transport = $factory->transportFor($intent);
        self::assertInstanceOf(EsmtpTransport::class, $transport);
        self::assertSame('smtp://127.0.0.1:19351', (string) $transport);

        $accountIntent = MailIntent::queue('contact-notification', 'record-3', 'operator', 'operator@example.org', [], new \DateTimeImmutable(), null, null, null, MailRoutePolicy::ACCOUNT);

        $this->expectException(MailAccountUnavailable::class);
        $factory->transportFor($accountIntent);
    }
}
