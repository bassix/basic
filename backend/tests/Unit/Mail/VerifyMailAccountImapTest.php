<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailAccountVersionConflict;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Application\VerifyMailAccountImap;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Imap\DdeboerSentMailbox;
use App\Core\Mail\Infrastructure\Imap\ImapConnection;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;

#[Group('critical')]
final class VerifyMailAccountImapTest extends TestCase
{
    private const string ADMIN = 'admin@example.test';

    /** One connection, one list of folders, and the session is closed and not dropped. */
    private const array ONE_SESSION = ['LIST' => 1, 'LOGIN' => 1, 'LOGOUT' => 1, 'connection' => 1];

    /** @var resource|null */
    private $server;

    /** What the scripted server saw, a line for each connection and command. */
    private string $seen;

    protected function setUp(): void
    {
        $this->seen = (string) tempnam(sys_get_temp_dir(), 'imap-');
    }

    protected function tearDown(): void
    {
        unlink($this->seen);

        if (\is_resource($this->server)) {
            proc_terminate($this->server, SIGKILL);
            proc_close($this->server);
        }
    }

    public function testAFailedVerificationStaysAFixedCodeButLogsTheClassAndARedactedMessage(): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.canary-host.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'canary-user@canary-mail.test', 'password' => 'cipher'], new \DateTimeImmutable('2026-11-09T10:00:00Z'), 'admin');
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
        $mailbox = new class() implements SentMailbox {
            /** @var MailServerNotReached::SILENT|MailServerNotReached::NO_TIME_LIMIT|MailServerNotReached::STARTTLS_UNSUPPORTED|null */
            public ?string $notReached = null;

            public function search(MailAccount $account, string $folder, string $messageId): SentMailboxResult
            {
                throw new \LogicException('unused');
            }

            public function append(MailAccount $account, string $folder, string $bytes, \DateTimeImmutable $date): SentMailboxResult
            {
                throw new \LogicException('unused');
            }

            public function verify(MailAccount $account): SentMailboxFolders
            {
                if (null !== $this->notReached) {
                    throw new MailServerNotReached($this->notReached);
                }

                throw new \RuntimeException('Connection to imap.canary-host.test failed for canary-user@canary-mail.test (canary-user)');
            }
        };
        $logger = new class() extends AbstractLogger {
            /** @var list<array{level:mixed,message:string,context:array<mixed>}> */
            public array $records = [];

            public function log(mixed $level, \Stringable|string $message, array $context = []): void
            {
                $this->records[] = ['level' => $level, 'message' => (string) $message, 'context' => $context];
            }
        };

        $result = new VerifyMailAccountImap($accounts, $mailbox, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), new FixedClock('2026-11-09 10:01:00'), $logger)->verify($account->version());

        self::assertSame('imap_unavailable', $result['errorCode']);
        self::assertCount(1, $logger->records);
        self::assertSame('warning', $logger->records[0]['level']);
        self::assertSame(\RuntimeException::class, $logger->records[0]['context']['exceptionClass']);
        self::assertSame('Connection to [redacted] failed for [redacted] ([redacted])', $logger->records[0]['context']['reason']);
        self::assertStringNotContainsString('canary', json_encode($logger->records, \JSON_THROW_ON_ERROR));

        foreach ([MailServerNotReached::SILENT, MailServerNotReached::NO_TIME_LIMIT, MailServerNotReached::STARTTLS_UNSUPPORTED] as $reason) {
            $mailbox->notReached = $reason;
            self::assertSame($reason, new VerifyMailAccountImap($accounts, $mailbox, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), new FixedClock('2026-11-09 10:01:00'), $logger)->verify($account->version())['errorCode']);
        }
    }

    /** The real adapter over a scripted server (#1669): LOGIN and LIST name the Sent folder; nothing claims APPEND. */
    public function testLoginAndListDetectTheSentFolderButLeaveAppendUnprovenAndCopyingOff(): void
    {
        $port = $this->serve(['INBOX', 'Sent', 'Drafts']);
        $account = $this->account('sealed', $port);
        $accounts = $this->accounts($account);
        $vault = $this->vault();
        $mailbox = new DdeboerSentMailbox($this->connection($vault, $port));

        $result = new VerifyMailAccountImap($accounts, $mailbox, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), new FixedClock('2026-11-26 10:00:00'))->verify($account->version());

        self::assertTrue($result['verified']);
        self::assertNull($result['errorCode']);
        self::assertSame(['Drafts', 'INBOX', 'Sent'], $result['folders']);
        self::assertSame('Sent', $result['detectedSent']);
        self::assertNull($result['canAppend'], 'LOGIN and LIST never prove APPEND permission; only a filing does.');
        self::assertTrue($account->imapVerified());
        self::assertSame('Sent', $account->sentFolder());
        self::assertSame('none', $account->copyMode(), 'Verification never switches filing on.');
        self::assertSame([1, 1], [$accounts->saves, $vault->opens]);
        self::assertSame([], $result['missing']);
        self::assertSame(self::ONE_SESSION, $this->seenBy($port));
    }

    /** The second as a server writes it (RFC 3501, 5.1.3). */
    #[TestWith(['Gesendete Elemente', 'Gesendete Elemente'])]
    #[TestWith(['Envoy&AOk-s', 'Envoyés'])]
    public function testTheSentFolderIsRecognisedInTheLanguagesOfTheAdmin(string $written, string $name): void
    {
        $port = $this->serve(['Archive', 'INBOX', $written]);

        self::assertSame($name, new DdeboerSentMailbox($this->connection($this->vault(), $port))->verify($this->account('sealed', $port))->detectedSent);
    }

    /** @param list<string> $folders */
    #[DataProvider('unsafeVerifications')]
    public function testIncompleteSettingsAMissingSentFolderAndAStaleVersionVerifyNothing(?string $password, array $folders, int $versionOffset, string $expected): void
    {
        $port = $this->serve($folders);
        $account = $this->account($password, $port);
        $accounts = $this->accounts($account);
        $vault = $this->vault();
        $mailbox = new DdeboerSentMailbox($this->connection($vault, $port));
        $verification = new VerifyMailAccountImap($accounts, $mailbox, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), new FixedClock('2026-11-26 10:00:00'));

        try {
            $result = $verification->verify($account->version() + $versionOffset);
            self::assertFalse($result['verified']);
            self::assertSame($expected, $result['errorCode']);
            self::assertNull($result['canAppend']);
        } catch (MailAccountVersionConflict) {
            self::assertSame('stale_version', $expected);
        }

        self::assertFalse($account->imapVerified());
        self::assertSame('', $account->sentFolder());
        self::assertSame(0, $accounts->saves);
        // Only the missing-folder case reaches the server: incomplete settings and a stale version open nothing.
        self::assertSame('sent_folder_unavailable' === $expected ? [1, self::ONE_SESSION] : [0, []], [$vault->opens, $this->seenBy($port)]);
    }

    /** @return iterable<string,array{?string,list<string>,int,string}> */
    public static function unsafeVerifications(): iterable
    {
        yield 'incomplete settings' => [null, ['INBOX', 'Sent'], 0, 'invalid_configuration'];

        yield 'no Sent folder' => ['sealed', ['Archive', 'INBOX'], 0, 'sent_folder_unavailable'];

        yield 'stale version' => ['sealed', ['INBOX', 'Sent'], 1, 'stale_version'];
    }

    #[DataProvider('starttlsConfigurations')]
    public function testStarttlsForImapReportsUnsupportedBeforeCheckingMissingSettings(string $host, string $username, ?string $password): void
    {
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => self::ADMIN, 'password' => null], ['host' => $host, 'port' => 143, 'encryption' => 'starttls', 'username' => $username, 'password' => $password], new \DateTimeImmutable('2026-11-26T09:00:00Z'), 'admin');
        $accounts = $this->accounts($account);
        $mailbox = self::createMock(SentMailbox::class);
        $mailbox->expects(self::never())->method('verify');
        $logger = new class() extends AbstractLogger {
            /** @var list<array{level:mixed,message:string,context:array<mixed>}> */
            public array $records = [];

            public function log(mixed $level, \Stringable|string $message, array $context = []): void
            {
                $this->records[] = ['level' => $level, 'message' => (string) $message, 'context' => $context];
            }
        };

        $result = new VerifyMailAccountImap($accounts, $mailbox, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), new FixedClock('2026-11-26 10:00:00'), $logger)->verify($account->version());

        self::assertFalse($result['verified']);
        self::assertSame('mail_starttls_unsupported', $result['errorCode']);
        self::assertSame([], $result['folders']);
        self::assertNull($result['detectedSent']);
        self::assertNull($result['canAppend']);
        self::assertFalse($account->imapVerified());
        self::assertSame(0, $accounts->saves);
        self::assertSame([], $logger->records);
    }

    /** @return iterable<string,array{string,string,?string}> */
    public static function starttlsConfigurations(): iterable
    {
        yield 'missing host' => ['', self::ADMIN, 'sealed'];

        yield 'missing username' => ['imap.example.test', '', 'sealed'];

        yield 'missing password' => ['imap.example.test', self::ADMIN, null];

        yield 'complete account' => ['imap.example.test', self::ADMIN, 'sealed'];
    }

    private function account(?string $password, int $port = 1143): MailAccount
    {
        return MailAccount::create('Mailbox', 'Sender', ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => self::ADMIN, 'password' => null], ['host' => '127.0.0.1', 'port' => $port, 'encryption' => 'none', 'username' => self::ADMIN, 'password' => $password], new \DateTimeImmutable('2026-11-26T09:00:00Z'), 'admin');
    }

    /** @return MailAccounts&object{saves:int} */
    private function accounts(MailAccount $account): MailAccounts
    {
        return new class($account) implements MailAccounts {
            public int $saves = 0;

            public function __construct(private readonly MailAccount $account)
            {
            }

            public function current(): MailAccount
            {
                return $this->account;
            }

            public function save(MailAccount $account): void
            {
                ++$this->saves;
            }

            public function rotate(MailAccount $account): void
            {
            }
        };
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

    /** The persona fixture bounds of a sink environment, as Compose and the native launcher set them. */
    private function connection(MailCredentialVault $vault, int $port): ImapConnection
    {
        return new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev']), '127.0.0.1', (string) $port, 'none', self::ADMIN, self::ADMIN . ',editorial@example.test,contact@example.test');
    }

    /**
     * @param list<string> $folders
     *
     * @return int the port of a server that ends with the test
     */
    private function serve(array $folders): int
    {
        $process = proc_open([PHP_BINARY, __DIR__ . '/../../Support/silent-imap-server.php', 'list', '', implode(',', $folders), $this->seen], [1 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $this->server = $process;

        return (int) fgets($pipes[1]);
    }

    /**
     * The server talks to one client after the other. So it greets this one when it has written down everything before it.
     *
     * @return array<string, int>
     */
    private function seenBy(int $port): array
    {
        $client = stream_socket_client('tcp://127.0.0.1:' . $port);
        self::assertIsResource($client);
        self::assertStringStartsWith('* OK', (string) fgets($client));
        fclose($client);
        $lines = file($this->seen, FILE_IGNORE_NEW_LINES);
        self::assertIsArray($lines);
        // The last connection is this one.
        self::assertSame('connection', array_pop($lines));
        $seen = array_intersect_key(array_count_values($lines), self::ONE_SESSION);
        ksort($seen);

        return $seen;
    }
}
