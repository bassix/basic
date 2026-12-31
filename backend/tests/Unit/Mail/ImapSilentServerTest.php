<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Application\ReadVerifiedInbox;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Imap\DdeboerBounceMailbox;
use App\Core\Mail\Infrastructure\Imap\DdeboerIncomingMailbox;
use App\Core\Mail\Infrastructure\Imap\DdeboerSentMailbox;
use App\Core\Mail\Infrastructure\Imap\ImapConnection;
use App\Core\Mail\Infrastructure\Imap\ImapListing;
use App\Core\Mail\Infrastructure\Imap\SharedMailServerState;
use App\Tests\Support\MutableClock;
use Ddeboer\Imap\ConnectionInterface;
use Ddeboer\Imap\MailboxInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Cache\Adapter\ArrayAdapter;

/** A mail server that accepts the connection and then says nothing (#2630). The IMAP extension alone would wait for ever. */
#[Group('critical')]
#[Group('serial')]
final class ImapSilentServerTest extends TestCase
{
    /** Seconds. The limit of these tests is 1 and the servers stay silent for 60 and more; a busy machine starts the second process late. */
    private const float GIVEN_UP = 25.0;

    /** The form in which the library passes on what the extension reported. */
    private const string TIMEOUT = "Authentication failed for user \"info@example.test\"\nimap_alerts (0):\nimap_errors (1):\n- TLS/SSL failure for imap.example.test: SSL negotiation failed";

    /** @var resource|null */
    private $server;

    protected function tearDown(): void
    {
        if (\is_resource($this->server)) {
            proc_terminate($this->server, SIGKILL);
            proc_close($this->server);
        }
    }

    /** The kernel completes the connection for a listening socket nobody accepts: the client waits for the first byte. */
    public function testBothImportsTheSentCopyAndTheCheckOfTheSettingsGiveUp(): void
    {
        $server = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($server);
        $account = $this->account($this->portOf(stream_socket_get_name($server, false)));

        foreach ([
            fn (ImapConnection $connection): mixed => new DdeboerIncomingMailbox($connection, $this->listing())->read($account, 'INBOX', null, 0, 50),
            fn (ImapConnection $connection): mixed => new DdeboerBounceMailbox($connection, $this->listing())->read($account, null, 0, 50),
            static fn (ImapConnection $connection): mixed => new DdeboerSentMailbox($connection)->search($account, 'Sent', '<copy@example.test>'),
            static fn (ImapConnection $connection): mixed => new DdeboerSentMailbox($connection)->append($account, 'Sent', "Message-ID: <copy@example.test>\r\n\r\n", new \DateTimeImmutable()),
            static fn (ImapConnection $connection): mixed => new DdeboerSentMailbox($connection)->verify($account),
        ] as $use) {
            self::assertLessThan(self::GIVEN_UP, $this->silence(fn (): mixed => $use($this->connection())));
        }
        fclose($server);
    }

    /** The limit belongs to the connection that is used. A test connection before it would prove nothing. */
    public function testServerThatWorkedAMomentAgoAndFallsSilentCannotHoldTheProcess(): void
    {
        $certificate = $this->certificate();
        // The extension trusts what OpenSSL trusts.
        putenv('SSL_CERT_FILE=' . $certificate);

        try {
            $account = $this->account($this->serve('once', $certificate));
            $handler = pcntl_signal_get_handler(SIGALRM);

            // The working session has the time a busy machine needs; only the silent one meets the short limit.
            self::assertSame('open', $this->connection(openSeconds: 30)->with($account, static fn (): string => 'open'));
            self::assertLessThan(self::GIVEN_UP, $this->silence(fn (): mixed => $this->connection()->with($account, static fn (): string => 'open')));
            self::assertSame($handler, pcntl_signal_get_handler(SIGALRM));
        } finally {
            putenv('SSL_CERT_FILE');
            unlink($certificate);
        }
    }

    public function testTheWorkerLeavesASilentServerAloneForAWhile(): void
    {
        $clock = new MutableClock();
        $state = new SharedMailServerState(new ArrayAdapter(), $clock);
        $account = $this->account(993);
        $attempts = 0;
        $connection = $this->connection($state, function () use (&$attempts): ConnectionInterface {
            if (3 === ++$attempts) {
                return self::createStub(ConnectionInterface::class);
            }
            usleep(1_050_000);

            throw new \RuntimeException(self::TIMEOUT);
        });

        $this->silence(static fn (): mixed => $connection->with($account, static fn (): bool => true));
        $this->silence(static fn (): mixed => $connection->with($account, static fn (): bool => true));
        self::assertSame(1, $attempts);
        self::assertTrue($state->isSilent($account));

        $clock->advance(31);
        $this->silence(static fn (): mixed => $connection->with($account, static fn (): bool => true));
        self::assertSame(2, $attempts);
        $clock->advance(31);
        self::assertTrue($connection->with($account, static fn (): bool => true));
        self::assertFalse($state->isSilent($account));
    }

    /** A server that says no has answered: the inbox counts a failed import then and no longer says that nobody answers. */
    public function testARefusedLoginAfterASilenceIsShownAsAFailureAndNotAsSilence(): void
    {
        $account = $this->account($this->serve('refuse'), 'none');
        $account->markVerified('imap');
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $clock = new MutableClock();
        $state = new SharedMailServerState(new ArrayAdapter(), $clock);
        $silent = $this->connection($state, static function (): never {
            usleep(1_050_000);

            throw new \RuntimeException(self::TIMEOUT);
        });
        $shown = [];

        foreach ([$silent, $this->connection($state, openSeconds: 30)] as $connection) {
            $inbox = new ReadVerifiedInbox($accounts, new DdeboerIncomingMailbox($connection, $this->listing()), $state);
            $failure = null;

            try {
                $inbox->read(null, 0, 50);
            } catch (\RuntimeException $failure) {
            }
            self::assertNotNull($failure, 'Neither a silent server nor a refused login gives a mailbox.');
            $shown[] = [$inbox->isSilence($failure), $inbox->serverFault()];
            $clock->advance(31);
        }
        self::assertSame([[true, 'mail_server_silent'], [false, null]], $shown);
    }

    /** The copy arrives over one connection and its place is asked for over a second one. */
    public function testASilenceAfterTheCopyArrivedSaysSo(): void
    {
        $mailbox = $this->createMock(MailboxInterface::class);
        $mailbox->expects(self::once())->method('addMessage')->willReturn(true);
        $open = self::createStub(ConnectionInterface::class);
        $open->method('getMailbox')->willReturn($mailbox);
        $calls = 0;
        $connection = $this->connection(null, static function () use (&$calls, $open): ConnectionInterface {
            if (1 === ++$calls) {
                return $open;
            }
            usleep(1_050_000);

            throw new \RuntimeException(self::TIMEOUT);
        });

        try {
            new DdeboerSentMailbox($connection)->append($this->account(993), 'Sent', "Message-ID: <copy@example.test>\r\n\r\n", new \DateTimeImmutable());
            self::fail('A silent server cannot name the UID.');
        } catch (MailServerNotReached $silent) {
            self::assertTrue($silent->filed);
        }
    }

    /** Neither a slow job in an open mailbox nor a login that is refused slowly says that the server is silent. */
    public function testOnlyAVainWaitForTheServerPausesIt(): void
    {
        $state = new SharedMailServerState(new ArrayAdapter(), new MutableClock());
        $account = $this->account(993);
        $slow = static function (): never {
            usleep(1_050_000);

            throw new \RuntimeException("Authentication failed\nimap_errors (1):\n- [AUTHENTICATIONFAILED] or a folder that cannot be read");
        };

        foreach ([[null, $slow], [$slow, static fn (): bool => true]] as [$connect, $work]) {
            try {
                $this->connection($state, $connect ?? fn (): ConnectionInterface => self::createStub(ConnectionInterface::class))->with($account, $work);
                self::fail('The failure must be reported.');
            } catch (\RuntimeException $failure) {
                self::assertNotInstanceOf(MailServerNotReached::class, $failure);
                self::assertSame('IMAP operation failed.', $failure->getMessage());
            }
            self::assertFalse($state->pausing($account));
        }
    }

    /** @return int the port of a scripted server that ends with the test */
    private function serve(string $mode, string $certificate = ''): int
    {
        $process = proc_open([PHP_BINARY, __DIR__ . '/../../Support/silent-imap-server.php', $mode, $certificate], [1 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $this->server = $process;

        return (int) fgets($pipes[1]);
    }

    private function listing(): ImapListing
    {
        return new ImapListing(new ArrayAdapter(), new NullLogger());
    }

    /** @param \Closure(): mixed $work
     * @return float seconds until the server was given up */
    private function silence(\Closure $work): float
    {
        $started = microtime(true);

        try {
            $work();
        } catch (MailServerNotReached $notReached) {
            self::assertSame(MailServerNotReached::SILENT, $notReached->reason);

            return microtime(true) - $started;
        }

        self::fail('A silent server cannot answer.');
    }

    /** Certificate and key for `localhost`, both in one file. */
    private function certificate(): string
    {
        $settings = (string) tempnam(sys_get_temp_dir(), 'imap-');
        file_put_contents($settings, "[req]\ndistinguished_name=name\n[name]\n[host]\nsubjectAltName=DNS:localhost\nbasicConstraints=critical,CA:TRUE\n");
        $options = ['config' => $settings, 'digest_alg' => 'sha256', 'private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1', 'x509_extensions' => 'host'];
        $key = openssl_pkey_new($options);
        self::assertInstanceOf(\OpenSSLAsymmetricKey::class, $key);
        $request = openssl_csr_new(['commonName' => 'localhost'], $key, $options);
        self::assertInstanceOf(\OpenSSLCertificateSigningRequest::class, $request);
        $signed = openssl_csr_sign($request, null, $key, 1, $options);
        self::assertInstanceOf(\OpenSSLCertificate::class, $signed);
        openssl_x509_export($signed, $certificate);
        openssl_pkey_export($key, $private, null, $options);
        unlink($settings);
        $path = (string) tempnam(sys_get_temp_dir(), 'imap-');
        file_put_contents($path, $certificate . $private);

        return $path;
    }

    private function portOf(string|false $address): int
    {
        return (int) substr((string) strrchr((string) $address, ':'), 1);
    }

    /** @param (\Closure(string,string,string,string,string): ConnectionInterface)|null $connector */
    private function connection(?MailServerState $state = null, ?\Closure $connector = null, int $openSeconds = 1): ImapConnection
    {
        $vault = self::createStub(MailCredentialVault::class);
        $vault->method('open')->willReturn('password');

        return new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']), '', '', '', '', connector: $connector, state: $state, openSeconds: $openSeconds);
    }

    private function account(int $port, string $encryption = 'tls'): MailAccount
    {
        return MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => 'localhost', 'port' => $port, 'encryption' => $encryption, 'username' => 'info@example.test', 'password' => 'sealed'], new \DateTimeImmutable(), 'admin');
    }
}
