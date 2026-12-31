<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Imap\DdeboerSentMailbox;
use App\Core\Mail\Infrastructure\Imap\ImapConnection;
use Ddeboer\Imap\ConnectionInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\DataProviderExternal;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ImapConnectionSinkBoundaryTest extends TestCase
{
    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap */
    #[DataProvider('restoredProductionEndpoints')]
    public function testSinkModesRejectRestoredProductionEndpointBeforeCredentialAccess(string $mode, array $imap): void
    {
        $vault = $this->vault();
        $connection = new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode]), 'mailer', '1143', 'none', 'test-user', connector: static function (): never {
            self::fail('Rejected endpoints must never construct a client.');
        });
        $called = false;

        try {
            $connection->with($this->account($imap), static function () use (&$called): void {
                $called = true;
            });
            self::fail('A restored production mailbox must be denied before connection.');
        } catch (\RuntimeException $exception) {
            self::assertSame('IMAP test endpoint is unavailable.', $exception->getMessage());
        }

        self::assertSame(0, $vault->opens);
        self::assertFalse($called);
    }

    /** @return iterable<string, array{string,array{host:string,port:int,encryption:string,username:string,password:?string}}> */
    public static function restoredProductionEndpoints(): iterable
    {
        $production = ['host' => 'imap.production.example', 'port' => 993, 'encryption' => 'tls', 'username' => 'operator', 'password' => 'sealed'];

        foreach (['dev', 'staging', 'minimal', 'e2e'] as $mode) {
            yield $mode . ' restored host' => [$mode, $production];
        }

        yield 'mismatched host' => ['staging', ['host' => 'imap.production.example', 'port' => 1143, 'encryption' => 'none', 'username' => 'test-user', 'password' => 'sealed']];

        yield 'mismatched port' => ['staging', ['host' => 'mailer', 'port' => 993, 'encryption' => 'none', 'username' => 'test-user', 'password' => 'sealed']];

        yield 'mismatched encryption' => ['staging', ['host' => 'mailer', 'port' => 1143, 'encryption' => 'tls', 'username' => 'test-user', 'password' => 'sealed']];

        yield 'mismatched username' => ['staging', ['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'operator', 'password' => 'sealed']];
    }

    /**
     * Sent filing behind a rejected boundary (#1669): a restored production mailbox opens no credential and no
     * connection, and the lookup stays uncertain. It is never reported absent, which would let the worker APPEND.
     */
    public function testSentFilingBehindARejectedEndpointStaysUncertainWithoutCredentialOrConnection(): void
    {
        $vault = $this->vault();
        $mailbox = new DdeboerSentMailbox(new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'staging']), 'mailer', '1143', 'none', 'test-user', connector: static function (): never {
            self::fail('Rejected endpoints must never construct a client.');
        }));
        $account = $this->account(['host' => 'imap.production.example', 'port' => 993, 'encryption' => 'tls', 'username' => 'operator', 'password' => 'sealed']);

        self::assertSame('uncertain', $mailbox->search($account, 'Sent', '<019a0000-0000-7000-8000-000000000031@basic.invalid>')->state);
        self::assertSame('uncertain', $mailbox->append($account, 'Sent', "Message-ID: <019a0000-0000-7000-8000-000000000031@basic.invalid>\r\n\r\nBody", new \DateTimeImmutable())->state);

        try {
            $mailbox->verify($account);
            self::fail('Verification behind a rejected endpoint must fail.');
        } catch (\RuntimeException $exception) {
            self::assertSame('IMAP test endpoint is unavailable.', $exception->getMessage());
        }

        self::assertSame(0, $vault->opens);
    }

    public function testSinkModeDeniesAnUnconfiguredTestEndpoint(): void
    {
        $vault = $this->vault();
        $connection = new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'staging']), '', '', '', '', connector: static function (): never {
            self::fail('Missing bounds must never construct a client.');
        });

        try {
            $connection->with($this->account(['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'test-user', 'password' => 'sealed']), static fn (): null => null);
            self::fail('An absent test endpoint must fail closed.');
        } catch (\RuntimeException $exception) {
            self::assertSame('IMAP test endpoint is unavailable.', $exception->getMessage());
        }

        self::assertSame(0, $vault->opens);
    }

    public function testScriptedConnectionClosesAndRedactsWorkFailure(): void
    {
        $vault = $this->vault();
        $client = self::createMock(ConnectionInterface::class);
        $client->expects(self::once())->method('close');
        $connections = 0;
        $connection = new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'staging']), 'mailer', '1143', 'none', 'test-user', connector: static function () use (&$connections, $client): ConnectionInterface {
            ++$connections;

            return $client;
        });

        try {
            $connection->with($this->account(['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'test-user', 'password' => 'sealed']), static function (ConnectionInterface $actual) use ($client): never {
                self::assertSame($client, $actual);

                throw new \RuntimeException('test-only-password provider diagnostic');
            });
        } catch (\RuntimeException $exception) {
            self::assertSame('IMAP operation failed.', $exception->getMessage());
        }

        self::assertSame(1, $vault->opens);
        self::assertSame(1, $connections);
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap
     * @param array<string,string> $bounds
     */
    #[DataProviderExternal(MailRoutePolicyTest::class, 'fixtureBounds')]
    public function testPersonaBoundsBeforeVaultAndConnector(string $mode, array $imap, array $bounds, bool $allowed): void
    {
        $this->assertConnection($mode, $imap, $bounds, $allowed);
    }

    public function testLegacySingularAndProductionBehaviorRemainUsable(): void
    {
        $this->assertConnection('staging', ['username' => 'legacy-user'] + MailRoutePolicyTest::FIXTURE, ['users' => ''] + MailRoutePolicyTest::BOUNDS, true);
        $this->assertConnection('prod', ['host' => 'imap.production.example'] + MailRoutePolicyTest::FIXTURE, ['users' => 'malformed'] + MailRoutePolicyTest::BOUNDS, true);
    }

    public function testExactConfiguredTestMailboxPassesTheBoundaryAndRedactsAuthenticationFailure(): void
    {
        $vault = $this->vault();
        $connections = 0;
        $connection = new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'staging']), '127.0.0.1', '1', 'none', 'test-user', connector: static function () use (&$connections): never {
            ++$connections;

            throw new \RuntimeException('test-only-password provider diagnostic');
        });
        $called = false;

        try {
            $connection->with($this->account(['host' => '127.0.0.1', 'port' => 1, 'encryption' => 'none', 'username' => 'test-user', 'password' => 'sealed']), static function () use (&$called): void {
                $called = true;
            });
            self::fail('The scripted authentication must fail.');
        } catch (\RuntimeException $exception) {
            self::assertSame('IMAP operation failed.', $exception->getMessage());
        }

        self::assertSame(1, $vault->opens);
        self::assertSame(1, $connections);
        self::assertFalse($called);
    }

    public function testStarttlsThrowsUnsupportedBeforeVaultConnectorAndState(): void
    {
        $vault = $this->vault();
        $state = $this->createMock(MailServerState::class);
        $state->expects(self::never())->method(self::anything());
        $connection = new ImapConnection(
            $vault,
            MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']),
            '',
            '',
            '',
            '',
            connector: static function (): never {
                self::fail('STARTTLS must never construct an IMAP client.');
            },
            state: $state,
        );
        $called = false;

        try {
            $connection->with($this->account(['host' => 'imap.example.test', 'port' => 143, 'encryption' => 'starttls', 'username' => 'operator', 'password' => 'sealed']), static function () use (&$called): void {
                $called = true;
            });
            self::fail('IMAP STARTTLS must be rejected before opening credentials or connecting.');
        } catch (MailServerNotReached $exception) {
            self::assertSame(MailServerNotReached::STARTTLS_UNSUPPORTED, $exception->reason);
        }

        self::assertSame(0, $vault->opens);
        self::assertFalse($called);
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap
     * @param array<string,string> $bounds
     */
    private function assertConnection(string $mode, array $imap, array $bounds, bool $allowed): void
    {
        $connects = $allowed && 'starttls' !== $imap['encryption'];
        $vault = $this->vault();
        $client = self::createMock(ConnectionInterface::class);
        $client->expects($connects ? self::once() : self::never())->method('close');
        $connections = 0;
        $connection = new ImapConnection(
            $vault,
            MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode]),
            $bounds['host'],
            $bounds['port'],
            $bounds['encryption'],
            'legacy-user',
            $bounds['users'],
            $bounds['nativeHost'],
            static function (string $host, string $port, string $flags, string $user, string $password) use (&$connections, $connects, $imap, $client): ConnectionInterface {
                ++$connections;
                self::assertTrue($connects);
                self::assertSame(str_contains($imap['host'], ':') ? '[' . $imap['host'] . ']' : $imap['host'], $host);
                self::assertSame((string) $imap['port'], $port);
                self::assertSame(match ($imap['encryption']) {
                    'tls'   => '/imap/ssl/validate-cert',
                    default => '/imap/notls',
                }, $flags);
                self::assertSame($imap['username'], $user);
                self::assertSame('test-only-password', $password);

                return $client;
            },
        );
        $called = false;

        try {
            $result = $connection->with($this->account($imap), static function (ConnectionInterface $actual) use (&$called, $client): string {
                self::assertSame($client, $actual);
                $called = true;

                return 'completed';
            });
            self::assertTrue($connects);
            self::assertSame('completed', $result);
        } catch (MailServerNotReached $exception) {
            self::assertTrue($allowed);
            self::assertSame(MailServerNotReached::STARTTLS_UNSUPPORTED, $exception->reason);
        } catch (\RuntimeException $exception) {
            self::assertFalse($allowed);
            self::assertSame('IMAP test endpoint is unavailable.', $exception->getMessage());
        }
        self::assertSame($connects ? 1 : 0, $vault->opens);
        self::assertSame($connects ? 1 : 0, $connections);
        self::assertSame($connects, $called);
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap */
    private function account(array $imap): MailAccount
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], $imap, new \DateTimeImmutable(), 'admin');
        $account->markVerified('imap');

        return $account;
    }

    /** @return MailCredentialVault&object{opens:int} */
    private function vault(): MailCredentialVault
    {
        return new class() implements MailCredentialVault {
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
    }
}
