<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\MailServerNotReached;
use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Domain\MailAccount;
use Ddeboer\Imap\ConnectionInterface;
use Ddeboer\Imap\Exception\ResourceCheckFailureException;
use Ddeboer\Imap\Server;

/**
 * One bounded authenticated IMAP session; errors never reveal provider diagnostics or credentials. The background worker
 * sends all mail of the website and reads the mailbox as well, so a server that stays silent must cost it seconds only:
 * opening has a limit (`BlockedCall`), and afterwards the server is left alone for a while (`MailServerState`).
 */
final readonly class ImapConnection
{
    /** @param (\Closure(string,string,string,string,string): ConnectionInterface)|null $connector */
    public function __construct(
        private MailCredentialVault $vault,
        private MailRoutePolicy $routePolicy,
        private string $testHost,
        private string $testPort,
        private string $testEncryption,
        private string $testUsername,
        private string $testUsernames = '',
        private ?string $nativeSinkHost = null,
        private ?\Closure $connector = null,
        private ?MailServerState $state = null,
        private int $openSeconds = 5,
        private BlockedCall $limit = new BlockedCall(),
    ) {
    }

    /** @template T
     * @param callable(ConnectionInterface): T $work
     *
     * @return T
     *
     * @throws MailServerNotReached when the mailbox was not opened in time; nothing was done there
     */
    public function with(MailAccount $account, callable $work): mixed
    {
        $this->endpoint($account);

        if (true === $this->state?->pausing($account)) {
            throw new MailServerNotReached(MailServerNotReached::SILENT);
        }
        $timeouts = [];
        $connection = null;

        try {
            if (!$this->connector instanceof \Closure) {
                foreach ([IMAP_OPENTIMEOUT => $this->openSeconds, IMAP_READTIMEOUT => 10, IMAP_WRITETIMEOUT => 10, IMAP_CLOSETIMEOUT => 10] as $timeout => $seconds) {
                    $timeouts[$timeout] = imap_timeout($timeout);
                    imap_timeout($timeout, $seconds);
                }
            }
            $access = $this->access($account);
            $connection = $this->open($account, $this->connector ?? static fn (string $host, string $port, string $flags, string $username, string $password): ConnectionInterface => new Server($host, $port, $flags, ['DISABLE_AUTHENTICATOR' => 'GSSAPI'], retries: 0)->authenticate($username, $password), [$access->host, $access->port, $access->flags, $access->username, $access->password]);

            return $work($connection);
        } catch (MailServerNotReached|ImapFailure $known) {
            throw $known;
        } catch (\Throwable) {
            throw new ImapFailure();
        } finally {
            if ($connection instanceof ConnectionInterface) {
                @$connection->close();
            }

            if (!$this->connector instanceof \Closure) {
                imap_errors();
                imap_alerts();
            }

            foreach ($timeouts as $timeout => $value) {
                if (\is_int($value)) {
                    imap_timeout($timeout, $value);
                }
            }
        }
    }

    /** What a process of its own needs to sign in (`ImapFolderCheck`), after the same checks as every other session. */
    public function access(MailAccount $account): ImapAccess
    {
        [$host, $port, $flags, $username] = $this->endpoint($account);
        $password = $account->imapConfiguration()['password'];

        return new ImapAccess($host, $port, $flags, $username, null === $password ? '' : $this->vault->open($password));
    }

    /**
     * Only a vain wait for the server counts as silence. A quick refusal may be over at once, and a slow job inside an open
     * mailbox says nothing about the server. Every answer ends a remembered silence, a refusal as well.
     *
     * @param \Closure(string,string,string,string,string): ConnectionInterface $connect
     * @param array{string, string, string, string, string}                     $access
     */
    private function open(MailAccount $account, \Closure $connect, array $access): ConnectionInterface
    {
        $started = hrtime(true);

        try {
            $connection = $this->limit->limited($this->openSeconds, static fn (): ConnectionInterface => $connect(...$access));
        } catch (MailServerNotReached $notReached) {
            throw $notReached;
        } catch (\Throwable $failure) {
            // The library lists what the extension reported, one line for each: "- Connection failed to ...".
            preg_match_all('/^- (.+)$/m', $failure->getMessage(), $lines);
            $told = ImapFailure::of($lines[1]);

            if ($told->answered || $failure instanceof ResourceCheckFailureException) {
                $this->state?->answered($account);

                throw $told;
            }

            if ([] !== $lines[1] && hrtime(true) - $started >= $this->openSeconds * 1_000_000_000) {
                $this->state?->silent($account);

                throw new MailServerNotReached(MailServerNotReached::SILENT);
            }

            throw $failure;
        }
        $this->state?->answered($account);

        return $connection;
    }

    /** @return array{string, string, string, string} host, port, flags and user name of a mailbox this environment may contact */
    private function endpoint(MailAccount $account): array
    {
        $config = $account->imapConfiguration();

        // A restored production account remains verified in the database. In every sink environment,
        // only an independently configured test mailbox may be contacted, including during verification.
        if ('prod' !== $this->routePolicy->mode && !$this->admitsTestEndpoint($config)) {
            throw new \RuntimeException('IMAP test endpoint is unavailable.');
        }

        if ('' === $config['host'] || 1 === preg_match('/[{}\/\x00-\x20]/', $config['host']) || '' === $config['username']) {
            throw new \RuntimeException('IMAP configuration is unavailable.');
        }
        $flags = match ($config['encryption']) {
            'tls'      => '/imap/ssl/validate-cert',
            'starttls' => throw new MailServerNotReached(MailServerNotReached::STARTTLS_UNSUPPORTED),
            'none'     => '/imap/notls',
            default    => throw new \RuntimeException('IMAP encryption is invalid.'),
        };

        return [\str_contains($config['host'], ':') && !str_starts_with($config['host'], '[') ? '[' . $config['host'] . ']' : $config['host'], (string) $config['port'], $flags, $config['username']];
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $config */
    private function admitsTestEndpoint(array $config): bool
    {
        if ('' !== $this->testUsernames) {
            return MailRoutePolicy::admitsFixtureEndpoint($config, $this->testHost, $this->testPort, $this->testEncryption, $this->testUsernames, $this->nativeSinkHost);
        }

        return '' !== $this->testHost && ctype_digit($this->testPort)
            && (int) $this->testPort >= 1 && (int) $this->testPort <= 65535
            && in_array($this->testEncryption, ['none', 'starttls', 'tls'], true)
            && '' !== $this->testUsername && $config['host'] === $this->testHost
            && $config['port'] === (int) $this->testPort && $config['encryption'] === $this->testEncryption
            && $config['username'] === $this->testUsername;
    }
}
