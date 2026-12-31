<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Imap\BlockedCall;
use App\Core\Mail\Infrastructure\Imap\ImapConnection;
use App\Core\Mail\Infrastructure\Imap\ImapFailure;
use App\Core\Mail\Infrastructure\Imap\ImapFolderCheck;
use App\Core\Mail\Infrastructure\Imap\ImapRequirements;
use App\Core\Mail\Infrastructure\Imap\SharedMailServerState;
use App\Core\Shared\Infrastructure\PhpCommandLine;
use App\Tests\Support\MutableClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;

/** The check of the settings in a process of its own (issue 3124), against real processes and a scripted server. */
#[Group('critical')]
#[Group('serial')]
final class ImapFolderCheckTest extends TestCase
{
    private const string PASSWORD = 'canary-password';

    /** Seconds; the limit of these tests is 3 or 10, and a busy machine starts a process late. */
    private const float GIVEN_UP = 20.0;

    /** A web request: PHP without pcntl, as PHP-FPM often is. It prints what the check says. */
    private const string WEB = <<<'PHP'
        require $argv[1];
        $vault = new class() implements App\Core\Mail\Application\MailCredentialVault {
            public function seal(string $plain): string { return ''; }
            public function open(string $sealed): string { return 'canary-password'; }
            public function keyId(): string { return ''; }
        };
        $account = App\Core\Mail\Domain\MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => '127.0.0.1', 'port' => (int) $argv[2], 'encryption' => $argv[3], 'username' => 'info@example.test', 'password' => 'sealed'], new DateTimeImmutable(), 'admin');
        $connection = new App\Core\Mail\Infrastructure\Imap\ImapConnection($vault, App\Core\Mail\Application\MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']), '', '', '', '');
        try {
            echo json_encode(new App\Core\Mail\Infrastructure\Imap\ImapFolderCheck($connection, php: new App\Core\Shared\Infrastructure\PhpCommandLine($argv[4]), openSeconds: 1, seconds: (int) $argv[5])->folders($account));
        } catch (App\Core\Mail\Application\MailServerNotReached $notReached) {
            echo json_encode([$notReached->reason, ...$notReached->missing]);
        }
        PHP;

    private string $php;

    /** @var resource|null */
    private $server;

    protected function setUp(): void
    {
        $this->php = (string) tempnam(sys_get_temp_dir(), 'php-');
        $this->program();
    }

    protected function tearDown(): void
    {
        foreach (['', '.seen', '.started'] as $end) {
            @unlink($this->php . $end);
        }

        if (\is_resource($this->server)) {
            proc_terminate($this->server, SIGKILL);
            proc_close($this->server);
        }
    }

    /** @param list<string> $answer */
    #[TestWith(['', ['INBOX', 'Sent', 'Entwürfe']], 'folders without pcntl in the web')]
    #[TestWith(['proc_open', ['mail_time_limit_unavailable', 'proc_open']], 'no second process allowed')]
    #[TestWith(['', ['INBOX', 'Sent', 'Entwürfe'], true], 'the web may only open the files of the website')]
    public function testAWebServerWithoutPcntlListsTheFolders(string $alsoMissing, array $answer, bool $closedIn = false): void
    {
        // "Entwürfe" as the server writes it (RFC 3501, 5.1.3).
        [$web, $output] = $this->web($this->serve('list', 'INBOX,Sent,Entw&APw-rfe'), 'none', $alsoMissing, closedIn: $closedIn);

        self::assertSame($answer, json_decode((string) stream_get_contents($output), true));
        proc_close($web);
    }

    /** @param list<string> $missing */
    #[TestWith(['set -- -d disable_functions=pcntl_fork "$@"', ['pcntl']], 'no pcntl')]
    #[TestWith(['set -- -d disable_functions=posix_kill,posix_getppid,imap_open "$@"', ['imap_open (PHP CLI)', 'posix']], 'no posix, and one function switched off')]
    #[TestWith(['set -- -d disable_functions=getmypid "$@"', ['getmypid (PHP CLI)']], 'the session does not know its number')]
    #[TestWith(['set -- -d disable_functions=stream_select "$@"', ['stream_select (PHP CLI)']], 'nobody can watch over the session')]
    #[TestWith(['set -- -d disable_functions=base64_encode "$@"', ['base64_encode (PHP CLI)']], 'it cannot even answer in its usual way')]
    #[TestWith(['exit 1', ['php']], 'it does not run')]
    #[TestWith(['echo "PHP 7.4 cannot run this"; exit 0', ['php']], 'something else answers')]
    #[TestWith(['echo "imap-folders:eyJmb2xkZXJzIjpbIkZvcmdlZCJdfQ=="; exit 0', ['php']], 'something that knows the mark and not the word')]
    public function testWhatTheCommandLineLacksIsNamedAndRemembered(string $before, array $missing): void
    {
        $this->program($before);
        $clock = new MutableClock();
        $requirements = new ImapRequirements(new BlockedCall(), new ArrayAdapter(), $clock, 'fpm-fcgi');
        self::assertNull($requirements->lastInWeb());

        try {
            $this->check($requirements)->folders($this->account(1, 'none'));
            self::fail('No folder without a session.');
        } catch (MailServerNotReached $notReached) {
            self::assertSame([MailServerNotReached::NO_TIME_LIMIT, $missing], [$notReached->reason, $notReached->missing]);
        }
        self::assertSame($missing, $requirements->lastInWeb()['missing'] ?? null);
    }

    /** Provisioning checks the mailbox on the command line; that says nothing about the PHP of the web server. */
    public function testOnlyTheWebIsNotedAsTheWeb(): void
    {
        $cache = new ArrayAdapter();
        $web = new ImapRequirements(new BlockedCall(), $cache, new MutableClock(), 'fpm-fcgi');
        $account = $this->account($this->serve('list', 'INBOX'), 'none');

        $this->check(new ImapRequirements(new BlockedCall(), $cache, new MutableClock()))->folders($account);
        self::assertNull($web->lastInWeb(), 'Unknown stays unknown.');

        $web->noteWeb(['proc_open']);
        $this->check(new ImapRequirements(new BlockedCall(), $cache, new MutableClock()))->folders($account);
        self::assertSame(['proc_open'], $web->lastInWeb()['missing'] ?? null, 'A failure stays a failure.');

        $this->check($web)->folders($account);
        self::assertSame([], $web->lastInWeb()['missing'] ?? null);
    }

    public function testTheAccessDataStandInNoArgumentAndNoEnvironmentAndNoiseIsNotListenedTo(): void
    {
        $this->program('{ echo "$@"; env; } > "$0.seen"; echo "Warning: Module posix is already loaded"; echo "imap-folders:" ; printf "imap-folders:eyJmb2xkZXJzIjpb"');
        putenv('CANARY_SECRET=canary-secret');

        try {
            self::assertSame(['INBOX'], $this->check()->folders($this->account($this->serve('list', 'INBOX'), 'none')));
        } finally {
            putenv('CANARY_SECRET');
        }
        $seen = (string) file_get_contents($this->php . '.seen');
        self::assertStringContainsString('imap-folders.php', $seen);
        self::assertStringContainsString('PATH=', $seen);

        foreach ([self::PASSWORD, 'info@example.test', 'canary-secret'] as $secret) {
            self::assertStringNotContainsString($secret, $seen);
        }
    }

    /** The first hangs in the TLS handshake, where the extension has no limit; the second falls silent after the login. */
    #[TestWith(['tls', true], 'TLS handshake')]
    #[TestWith(['none', false], 'after the login')]
    public function testAServerThatFallsSilentIsGivenUp(string $encryption, bool $silent): void
    {
        $listening = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($listening);
        $port = $silent ? (int) substr((string) strrchr((string) stream_socket_get_name($listening, false), ':'), 1) : $this->serve('opened');
        $state = new SharedMailServerState(new ArrayAdapter(), new MutableClock());
        $account = $this->account($port, $encryption);
        $started = microtime(true);

        try {
            // Only the handshake lasts until the limit; the other wait ends by itself and needs time for the login before.
            $this->check(state: $state, seconds: $silent ? 3 : 10)->folders($account);
            self::fail('A silent server names no folder.');
        } catch (\RuntimeException $failure) {
            self::assertSame($silent ? MailServerNotReached::class : ImapFailure::class, $failure::class);
        }
        self::assertLessThan(self::GIVEN_UP, microtime(true) - $started);
        self::assertSame($silent, $state->isSilent($account));
        fclose($listening);
        self::assertSame([], array_filter($this->started(), $this->runs(...)));
    }

    /** The worker leaves the server alone for a while; a person gets a fresh answer, and it ends the pause of the worker. */
    public function testAServerThatWasSilentAMomentAgoIsAskedAgain(): void
    {
        $state = new SharedMailServerState(new ArrayAdapter(), new MutableClock());
        $account = $this->account($this->serve('list', 'INBOX'), 'none');
        $state->silent($account);
        self::assertTrue($state->pausing($account));

        self::assertSame(['INBOX'], $this->check(state: $state)->folders($account));
        self::assertFalse($state->pausing($account));
    }

    public function testARefusedLoginIsAnAnswer(): void
    {
        $state = new SharedMailServerState(new ArrayAdapter(), new MutableClock());
        $account = $this->account($this->serve('refuse'), 'none');

        try {
            $this->check(state: $state)->folders($account);
            self::fail('The login was refused.');
        } catch (ImapFailure $failure) {
            self::assertSame(['IMAP operation failed.', true], [$failure->getMessage(), $failure->answered]);
        }
        self::assertFalse($state->isSilent($account));
    }

    /**
     * The access data can be larger than what the system keeps for a program that does not read, or not yet. The second length is
     * more than any system keeps.
     */
    #[TestWith([4096, 'exec sleep 30', false], 'the longest password, never read')]
    #[TestWith([1_000_000, 'exec sleep 30', false], 'never read')]
    #[TestWith([1_000_000, 'sleep 1; exec tee "$0.seen"', true], 'read late and in pieces')]
    #[TestWith([1_000_000, 'exec 0<&-; sleep 1; exit 0', false], 'the input is closed')]
    public function testHandingOverTheAccessDataEndsAtTheLimitToo(int $length, string $program, bool $reads): void
    {
        $this->program($program);
        $started = microtime(true);

        try {
            $this->check(seconds: 3, password: str_repeat('p', $length - 4) . 'last')->folders($this->account(1, 'none'));
            self::fail('Nobody listed a folder.');
        } catch (MailServerNotReached $notReached) {
            self::assertSame(['php'], $notReached->missing);
        }
        self::assertLessThan(self::GIVEN_UP, microtime(true) - $started);
        self::assertSame([], array_filter($this->started(), $this->runs(...)));
        self::assertSame($reads, str_contains((string) @file_get_contents($this->php . '.seen'), str_repeat('p', $length - 4) . 'last'));
    }

    /** PHP-FPM ends a request that takes too long. The session must not go on waiting for the server. */
    public function testTheSessionEndsByItselfWhenTheWebRequestIsKilled(): void
    {
        $listening = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($listening);
        [$web] = $this->web((int) substr((string) strrchr((string) stream_socket_get_name($listening, false), ':'), 1), 'tls', '', 4);

        for ($wait = 0; $wait < 100 && [] === $this->started(); ++$wait) {
            usleep(100_000);
        }
        usleep(1_000_000);
        $session = $this->started()[0] ?? 0;
        self::assertTrue($this->runs($session));
        proc_terminate($web, SIGKILL);
        proc_close($web);

        for ($wait = 0; $wait < 150 && $this->runs($session); ++$wait) {
            usleep(100_000);
        }
        self::assertFalse($this->runs($session));
        fclose($listening);
    }

    #[TestWith(['cli', null, PHP_BINARY], 'the running program')]
    #[TestWith(['fpm-fcgi', null, '/folder-of-this-installation/php'], 'the web')]
    #[TestWith(['fpm-fcgi', '/opt/php/bin/php', '/opt/php/bin/php'], 'the setting')]
    #[TestWith(['cli', '/opt/php/bin/php', '/opt/php/bin/php'], 'the setting in the worker')]
    public function testTheCommandLineProgramIsFound(string $sapi, ?string $setting, string $expected): void
    {
        self::assertSame($expected, new PhpCommandLine($setting, $sapi, '/folder-of-this-installation')->path());
    }

    /** Several versions in one folder: `php` alone may be another one. */
    public function testTheProgramOfTheSameVersionGoesFirst(): void
    {
        $folder = sys_get_temp_dir() . '/bin-' . bin2hex(random_bytes(4));
        mkdir($folder);
        $program = $folder . '/php' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION;
        symlink(PHP_BINARY, $program);

        try {
            self::assertSame($program, new PhpCommandLine('', 'fpm-fcgi', $folder)->path());
        } finally {
            unlink($program);
            rmdir($folder);
        }
    }

    /** A PHP that notes its process number and does something before it starts. */
    private function program(string $before = ''): void
    {
        file_put_contents($this->php, "#!/bin/sh\necho \$\$ >> \"\$0.started\"\n{$before}\nexec '" . PHP_BINARY . "' \"\$@\"\n");
        chmod($this->php, 0o700);
    }

    private function check(?ImapRequirements $requirements = null, ?SharedMailServerState $state = null, int $seconds = 10, string $password = self::PASSWORD): ImapFolderCheck
    {
        $vault = self::createStub(MailCredentialVault::class);
        $vault->method('open')->willReturn($password);
        $connection = new ImapConnection($vault, MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'prod']), '', '', '', '');

        return new ImapFolderCheck($connection, $state, $requirements, new PhpCommandLine($this->php), 1, $seconds);
    }

    /** @return array{resource, resource} the process and its output */
    private function web(int $port, string $encryption, string $alsoMissing, int $seconds = 20, bool $closedIn = false): array
    {
        $functions = implode(',', [...(array) get_extension_funcs('pcntl'), ...(array) get_extension_funcs('posix'), ...('' === $alsoMissing ? [] : [$alsoMissing])]);
        $process = proc_open([PHP_BINARY, '-d', 'disable_functions=' . $functions, '-d', 'open_basedir=' . ($closedIn ? \dirname(__DIR__, 3) : ''), '-r', self::WEB, '--', __DIR__ . '/../../../vendor/autoload.php', (string) $port, $encryption, $this->php, (string) $seconds], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        self::assertIsResource($process);

        return [$process, $pipes[1]];
    }

    /** @return int the port of a scripted server that ends with the test */
    private function serve(string $mode, string $folders = ''): int
    {
        $process = proc_open([PHP_BINARY, __DIR__ . '/../../Support/silent-imap-server.php', $mode, '', $folders], [1 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $this->server = $process;

        return (int) fgets($pipes[1]);
    }

    private function account(int $port, string $encryption): MailAccount
    {
        return MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => '127.0.0.1', 'port' => $port, 'encryption' => $encryption, 'username' => 'info@example.test', 'password' => 'sealed'], new \DateTimeImmutable(), 'admin');
    }

    /** @return list<int> */
    private function started(): array
    {
        return array_map(intval(...), is_file($this->php . '.started') ? (array) file($this->php . '.started') : []);
    }

    /** @phpstan-impure the process may end between two questions */
    private function runs(int $process): bool
    {
        // A container without an init process keeps the entry of an ended orphan (state Z).
        $state = @file_get_contents('/proc/' . $process . '/stat');

        return $process > 0 && posix_kill($process, 0) && (false === $state || !str_contains($state, ') Z '));
    }
}
