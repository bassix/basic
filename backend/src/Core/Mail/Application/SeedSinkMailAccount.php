<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\BestEffortSeeder;
use App\Core\Shared\Application\Clock;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Keeps the environment's own sink account in step with its sink: creates it when no account exists and, once persona
 * mailboxes are configured (#1668), turns the untouched anonymous sink account into the Admin persona's mailbox (SMTP and
 * IMAP with the sealed mailbox password), then verifies both through the product's own verification. An account that an
 * operator saved, edited, paused or pointed elsewhere is never changed, verified or decrypted.
 */
final readonly class SeedSinkMailAccount implements BestEffortSeeder
{
    public const string CREATED = 'created';
    public const string REPLACED = 'replaced';
    public const string UPDATED = 'updated';
    public const string UNCHANGED = 'unchanged';
    public const string KEPT = 'kept';
    public const string NOT_APPLICABLE = 'not-applicable';

    private const string ACTOR = 'system:sink-seed';
    private const string LABEL = 'Development mail sink';

    /** Writers that never are an operator: this seeder, the product's IMAP verification it runs, and key rotation. */
    private const array SYSTEM_ACTORS = [self::ACTOR, 'system:imap-verification', 'system:secrets-rotation'];
    private const array NO_IMAP = ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null];

    /** @param array<string,mixed> $fixture */
    public function __construct(
        private MailAccounts $accounts,
        #[Autowire(lazy: true)]
        private VerifyMailAccountSmtp $verification,
        private MailRoutePolicy $routePolicy,
        private Clock $clock,
        #[Autowire(lazy: true)]
        private MailCredentialVault $vault,
        #[Autowire('%app.mail_seed_sink_dsn%')]
        private string $sinkDsn,
        #[Autowire('%env(default::DEV_NATIVE_MAILER_HOST)%')]
        private ?string $nativeSinkHost = null,
        private array $fixture = [],
        #[Autowire(lazy: true)]
        private ?VerifyMailAccountImap $imapVerification = null,
    ) {
    }

    public function seed(): void
    {
        $this->provision();
    }

    /**
     * Idempotent; never prints, logs or journals a credential (the journal records field names and the actor only).
     *
     * @return array{account:string,smtp:bool,imap:?bool,stale:bool,login:bool,adminLogin?:bool,operator?:bool}
     */
    public function provision(): array
    {
        $none = ['account' => self::NOT_APPLICABLE, 'smtp' => false, 'imap' => null, 'stale' => false, 'login' => false];

        if (!in_array($this->routePolicy->mode, ['dev', 'minimal', 'staging', 'e2e'], true)) {
            return $none;
        }
        $smtp = $this->sinkConfiguration();

        if (null === $smtp || ('minimal' === $this->routePolicy->mode && null === $smtp['password'])
            || !$this->routePolicy->admitsSmtpVerification($smtp)) {
            return $none;
        }
        $imap = null === $smtp['password'] ? null : $this->personaImap($smtp);
        $account = $this->accounts->current();
        $state = self::UNCHANGED;

        if (!$account instanceof MailAccount) {
            $account = MailAccount::create(self::LABEL, '', $this->sealed($smtp), $this->sealed($imap ?? self::NO_IMAP), $this->clock->now(), self::ACTOR);
            $this->accounts->save($account);
            $state = self::CREATED;
        } elseif (!$this->untouched($account, $smtp)) {
            // An operator's account stays as it is. Its stored verification may predate this environment's sink.
            $stale = $account->smtpReady() && !$this->routePolicy->admitsSmtpVerification($account->smtpConfiguration());

            $admin = $smtp['username'];
            // The journal records changed fields only: a writer other than the system is known, an unchanged save is not.
            $operator = [] !== array_diff(array_column($account->journal(), 'actor'), self::SYSTEM_ACTORS);

            return ['account' => self::KEPT, 'smtp' => $account->smtpReady(), 'imap' => $account->imapVerified(), 'stale' => $stale, 'login' => '' !== $account->smtpConfiguration()['username'],
                'adminLogin'  => '' !== $admin && $account->smtpConfiguration()['username'] === $admin, 'operator' => $operator];
        } else {
            $smtpSame = $this->same($account->smtpConfiguration(), $smtp);
            $imapSame = $this->same($account->imapConfiguration(), $imap ?? self::NO_IMAP);

            if (!$smtpSame || !$imapSame) {
                $anonymous = '' === $account->smtpConfiguration()['username'];
                // Only what differs is written: update() keeps a stored password (and so its verification) on null.
                $account->update(
                    $account->version(),
                    self::LABEL,
                    '',
                    $smtpSame ? [...$smtp, 'password' => null] : $this->target($smtp),
                    $imapSame ? [...$imap ?? self::NO_IMAP, 'password' => null] : $this->target($imap ?? self::NO_IMAP),
                    $this->clock->now(),
                    self::ACTOR
                );
                $this->accounts->save($account);
                $state = $anonymous ? self::REPLACED : self::UPDATED;
            }
        }

        // Verification through the product's own code paths, never by setting a flag. A paused account is the operator's.
        if (!$account->smtpReady() && !$account->paused()) {
            $this->verification->verify($account->version());
            $account = $this->accounts->current() ?? $account;
        }

        // IMAP is LOGIN/LIST (canAppend stays unknown); the Sent copy mode remains the operator's choice.
        if (null !== $imap && !$account->imapVerified() && $this->imapVerification instanceof VerifyMailAccountImap) {
            $this->imapVerification->verify($account->version());
            $account = $this->accounts->current() ?? $account;
        }

        return ['account' => $state, 'smtp' => $account->smtpReady(), 'imap' => null === $imap ? null : $account->imapVerified(), 'stale' => false, 'login' => '' !== $account->smtpConfiguration()['username']];
    }

    /**
     * The seeder's own account, untouched by any operator: written only by system actors, starter policy values, and the
     * host, port and security of this environment's sink. Either the anonymous sink account (no login, no stored password,
     * no IMAP) or the persona mailbox a previous run set (a login with a stored password, IMAP empty or on the sink host).
     * The login itself is not compared: the journal proves the seeder wrote it, and a renamed persona (a CD host's first
     * set-up, a registry address, the undo to the anonymous sink) must follow the environment instead of being kept.
     *
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $sink
     */
    private function untouched(MailAccount $account, array $sink): bool
    {
        $journal = $account->journal();

        if ([] === $journal || self::ACTOR !== $journal[0]['actor']) {
            return false;
        }

        foreach ($journal as $entry) {
            if (!in_array($entry['actor'], self::SYSTEM_ACTORS, true)) {
                return false;
            }
        }
        $view = $account->view();
        $smtp = $account->smtpConfiguration();
        $imap = $account->imapConfiguration();

        if (self::LABEL !== $view['label'] || '' !== $view['fromName'] || 'allowed' !== $view['replyMode'] || 'none' !== $view['copyMode']
            || $view['paused'] || [] !== $view['signature'] || $smtp['host'] !== $sink['host'] || $smtp['port'] !== $sink['port']
            || $smtp['encryption'] !== $sink['encryption']) {
            return false;
        }

        if ('' === $smtp['username']) {
            return null === $smtp['password'] && '' === $imap['host'] && '' === $imap['username'] && null === $imap['password'];
        }

        return null !== $smtp['password'] && ('' === $imap['host'] || $imap['host'] === $sink['host']);
    }

    /**
     * One protocol of the seeder's own, untouched account against the wanted login (the only account ever opened).
     * Random vault nonces: the opened value is compared. A password this key cannot open (sealed under another
     * SECRETS_KEY) does not match, so it is sealed again with the current key instead of failing every run.
     *
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $stored
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $wanted
     */
    private function same(array $stored, array $wanted): bool
    {
        $cipher = $stored['password'];
        $stored['password'] = $wanted['password'];

        if ($stored !== $wanted || (null === $cipher) !== (null === $wanted['password'])) {
            return false;
        }

        try {
            return null === $cipher || hash_equals((string) $wanted['password'], $this->vault->open($cipher));
        } catch (\InvalidArgumentException) {
            return false;
        }
    }

    /**
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $config
     *
     * @return array{host:string,port:int,encryption:string,username:string,password:?string}
     */
    private function sealed(array $config): array
    {
        return [...$config, 'password' => null === $config['password'] ? null : $this->vault->seal($config['password'])];
    }

    /**
     * The sealed login to write; an anonymous target clears a stored password explicitly ('' in update()).
     *
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $config
     *
     * @return array{host:string,port:int,encryption:string,username:string,password:string}
     */
    private function target(array $config): array
    {
        $sealed = $this->sealed($config);

        return [...$sealed, 'password' => $sealed['password'] ?? ''];
    }

    /**
     * The Admin persona's IMAP login at the environment's IMAP bound, or null when this environment has no persona IMAP.
     *
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp
     *
     * @return array{host:string,port:int,encryption:string,username:string,password:?string}|null
     */
    private function personaImap(array $smtp): ?array
    {
        $host = $this->fixture['MAIL_TEST_IMAP_HOST'] ?? null;
        $port = $this->fixture['MAIL_TEST_IMAP_PORT'] ?? null;
        $encryption = $this->fixture['MAIL_TEST_IMAP_ENCRYPTION'] ?? null;
        $users = $this->fixture['MAIL_TEST_IMAP_USERS'] ?? null;

        if (!is_string($host) || '' === $host || !is_string($port) || !ctype_digit($port) || !is_string($encryption)) {
            return null;
        }
        $imap = ['host' => $host, 'port' => (int) $port, 'encryption' => $encryption, 'username' => $smtp['username'], 'password' => $smtp['password']];

        return MailRoutePolicy::admitsFixtureEndpoint($imap, $host, $port, $encryption, $users, $this->nativeSinkHost) ? $imap : null;
    }

    /** @return array{host:string,port:int,encryption:string,username:string,password:?string}|null */
    private function sinkConfiguration(): ?array
    {
        try {
            $parts = parse_url($this->sinkDsn);
        } catch (\ValueError) {
            return null;
        }

        if (is_array($parts) && isset($parts['user'], $parts['pass'])) {
            return $this->personaConfiguration($parts);
        }

        // MAIL_SINK_DSN alone is not proof of a sink: retain the legacy anonymous contract.
        // Native development uses loopback; Compose and the native E2E service use mailer or smtp4dev.
        if (!is_array($parts) || 'smtp' !== ($parts['scheme'] ?? '') || !isset($parts['host'])
            || !$this->isSinkHost($parts['host'])
            || isset($parts['user']) || isset($parts['pass'])
            || isset($parts['path']) || isset($parts['query']) || isset($parts['fragment'])
            || !isset($parts['port']) || $parts['port'] < 1 || $parts['port'] > 65535) {
            return null;
        }

        return ['host' => trim($parts['host'], '[]'), 'port' => $parts['port'], 'encryption' => 'none', 'username' => '', 'password' => null];
    }

    /** @param array<string,mixed> $parts
     * @return array{host:string,port:int,encryption:string,username:string,password:?string}|null
     */
    private function personaConfiguration(array $parts): ?array
    {
        if (!in_array($parts['scheme'] ?? '', ['smtp', 'smtps'], true) || !is_string($parts['host'] ?? null)
            || !is_int($parts['port'] ?? null) || isset($parts['path']) || isset($parts['fragment'])
            || !is_string($parts['user'] ?? null) || !is_string($parts['pass'] ?? null)) {
            return null;
        }
        parse_str(is_string($parts['query'] ?? null) ? $parts['query'] : '', $options);

        if ([] !== array_diff(array_keys($options), ['auto_tls', 'require_tls'])
            || !in_array($options['auto_tls'] ?? 'false', ['false', '0'], true)
            || !in_array($options['require_tls'] ?? '0', ['false', 'true', '0', '1'], true)) {
            return null;
        }
        $smtp = ['host'  => trim($parts['host'], '[]'), 'port' => $parts['port'],
            'encryption' => 'smtps' === $parts['scheme'] ? 'tls' : (in_array($options['require_tls'] ?? '0', ['true', '1'], true) ? 'starttls' : 'none'),
            'username'   => rawurldecode($parts['user']), 'password' => rawurldecode($parts['pass'])];
        $users = $this->fixture['MAIL_TEST_SMTP_USERS'] ?? null;

        // Ordered ensured identities are Admin, Editorial, Contact. The installation owns only Admin's account.
        if (!is_string($users) || $smtp['username'] !== explode(',', $users)[0]
            || '' === $smtp['password'] || strlen($smtp['password']) > 4096 || 1 === preg_match('/[\x00-\x1F\x7F]/', $smtp['password'])
            || !MailRoutePolicy::admitsFixtureEndpoint(
                $smtp,
                $this->fixture['MAIL_TEST_SMTP_HOST'] ?? null,
                $this->fixture['MAIL_TEST_SMTP_PORT'] ?? null,
                $this->fixture['MAIL_TEST_SMTP_ENCRYPTION'] ?? null,
                $users,
                $this->nativeSinkHost
            )) {
            return null;
        }

        return $smtp;
    }

    private function isSinkHost(string $host): bool
    {
        if (in_array($host, ['mailer', 'smtp4dev', 'localhost', '127.0.0.1', '[::1]'], true)) {
            return true;
        }

        // The native E2E job discovers its smtp4dev service's private IPv4 address explicitly.
        return $host === $this->nativeSinkHost
            && false !== filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)
            && 1 === preg_match('/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/', $host);
    }
}
