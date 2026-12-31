<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Transport\AccountMailTransportFactory;
use App\Core\Mail\Infrastructure\Transport\DsnMailTransportFactory;
use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\EventDispatcher\EventDispatcher;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;

#[Group('critical')]
final class MailTransportRuntimeBoundaryTest extends TestCase
{
    #[DataProvider('sinkModes')]
    public function testRestoredProductionAccountIntentUsesOnlyCurrentSink(string $mode): void
    {
        $account = $this->account();
        [$factory, $vault] = $this->factory($mode, $account);

        $this->assertSink($factory, $this->intent($account, 'operator@example.org', MailRoutePolicy::ACCOUNT));
        self::assertSame(0, $vault->opens);
    }

    /** @return iterable<string, array{string}> */
    public static function sinkModes(): iterable
    {
        yield 'development' => ['dev'];

        yield 'minimal' => ['minimal'];

        yield 'end to end' => ['e2e'];

        yield 'staging without live test' => ['staging'];
    }

    public function testStagingNeedsCurrentAllowlistedRecipientAndReadyAccount(): void
    {
        $account = $this->account();
        [$factory, $vault] = $this->factory('staging', $account, '1', 'allowed@example.org');

        $this->assertSink($factory, $this->intent($account, 'disallowed@example.org', MailRoutePolicy::ACCOUNT));
        self::assertSame(0, $vault->opens);

        $transport = $factory->transportFor($this->intent($account, 'allowed@example.org', MailRoutePolicy::ACCOUNT));
        self::assertInstanceOf(EsmtpTransport::class, $transport);
        $stream = $transport->getStream();
        self::assertInstanceOf(SocketStream::class, $stream);
        self::assertSame('smtp.production.example', $stream->getHost());
        self::assertSame(1, $vault->opens);

        $smtp = $account->smtpConfiguration();
        $smtp['host'] = 'changed.production.example';
        $account->update($account->version(), 'Mailbox', 'Sender', $smtp, $account->imapConfiguration(), new \DateTimeImmutable(), 'admin');
        $this->assertSink($factory, $this->intent($account, 'allowed@example.org', MailRoutePolicy::ACCOUNT));
        self::assertSame(1, $vault->opens);
    }

    public function testRestoredBootstrapAndLegacyRoutesUseTheCurrentSink(): void
    {
        $account = $this->account();
        [$factory, $vault] = $this->factory('staging', $account, '1', 'allowed@example.org');

        $this->assertSink($factory, $this->intent(null, 'allowed@example.org', MailRoutePolicy::ENVIRONMENT_BOOTSTRAP));
        $this->assertSink($factory, $this->intent(null, 'allowed@example.org', null));
        $this->assertSink($factory, $this->intent(null, 'allowed@example.org', MailRoutePolicy::ACCOUNT));
        self::assertSame(0, $vault->opens);
    }

    public function testProductionKeepsPinnedAccountRouteAndPersistedSink(): void
    {
        $account = $this->account();
        [$factory, $vault] = $this->factory('prod', $account);

        $this->assertSink($factory, $this->intent($account, 'operator@example.org', MailRoutePolicy::SINK));
        self::assertSame(0, $vault->opens);

        $transport = $factory->transportFor($this->intent($account, 'operator@example.org', MailRoutePolicy::ACCOUNT));
        self::assertInstanceOf(EsmtpTransport::class, $transport);
        $stream = $transport->getStream();
        self::assertInstanceOf(SocketStream::class, $stream);
        self::assertSame('smtp.production.example', $stream->getHost());
        self::assertSame(1, $vault->opens);
    }

    private function account(): MailAccount
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.production.example', 'port' => 587, 'encryption' => 'starttls', 'username' => 'operator', 'password' => 'sealed'], ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null], new \DateTimeImmutable(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());

        return $account;
    }

    private function intent(?MailAccount $account, string $address, ?string $route): MailIntent
    {
        return MailIntent::queue('contact-notification', 'record-1', 'operator', $address, [], new \DateTimeImmutable(), $account?->id, $account?->version(), $account?->smtpFingerprint(), $route);
    }

    /** @return array{AccountMailTransportFactory, MailCredentialVault&object{opens:int}} */
    private function factory(string $mode, MailAccount $account, string $liveTest = '0', string $allowlist = ''): array
    {
        $events = new EventDispatcher();
        $mail = MailConfiguration::fromEnvironment([
            'MAILER_DSN'                => 'smtp://smtp.production.example:587',
            'MAIL_FROM_ADDRESS'         => 'sender@example.org',
            'MAIL_BOUNCE_ADDRESS'       => '',
            'MAIL_PUBLIC_REPLY_ADDRESS' => '',
            'MAIL_CLAIM_TIMEOUT'        => '120',
        ], 'prod');
        $vault = new class() implements MailCredentialVault {
            public int $opens = 0;

            public function seal(string $plain): string
            {
                throw new \LogicException();
            }

            public function open(string $sealed): string
            {
                ++$this->opens;

                return 'test-only-password';
            }

            public function keyId(): string
            {
                throw new \LogicException();
            }
        };
        $accounts = new readonly class($account) implements MailAccounts {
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
        };
        $policy = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode, 'MAIL_LIVE_TEST' => $liveTest, 'MAIL_LIVE_ALLOWLIST' => $allowlist]);

        return [new AccountMailTransportFactory(new DsnMailTransportFactory($mail, $events, new NullLogger(), 'smtp://127.0.0.1:19351'), $accounts, $vault, $events, $policy), $vault];
    }

    private function assertSink(AccountMailTransportFactory $factory, MailIntent $intent): void
    {
        self::assertSame('smtp://127.0.0.1:19351', (string) $factory->transportFor($intent));
    }
}
