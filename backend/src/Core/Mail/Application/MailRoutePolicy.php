<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Domain\MailAddress;

/** Resolves and exposes the one outbound route selected when a mail intent is queued. */
final readonly class MailRoutePolicy
{
    public const string ACCOUNT = 'account';
    public const string ENVIRONMENT_BOOTSTRAP = 'environment-bootstrap';
    public const string SINK = 'sink';

    private const array MODES = ['prod', 'staging', 'dev', 'minimal', 'e2e'];

    /** @param list<string> $allowlist normalized, complete email addresses
     * @param array{host:string,port:int,encryption:string,username:string}|null $smtpTestEndpoint
     */
    private function __construct(
        public string $mode,
        private bool $liveTest,
        private array $allowlist,
        private ?array $smtpTestEndpoint = null,
        /** @var array<string,mixed> */
        private array $fixture = [],
    ) {
    }

    /** @param array<string,mixed> $env */
    public static function fromEnvironment(array $env): self
    {
        $mode = strtolower(is_string($env['DOCKER_MODE'] ?? null) ? trim($env['DOCKER_MODE']) : '');

        if (!in_array($mode, self::MODES, true)) {
            throw new \InvalidArgumentException('DOCKER_MODE must be one of prod, staging, dev, minimal or e2e.');
        }

        // Production ignores the live-test switches entirely by design.
        if ('prod' === $mode) {
            return new self($mode, false, []);
        }

        $flag = is_string($env['MAIL_LIVE_TEST'] ?? null) ? trim($env['MAIL_LIVE_TEST']) : '';
        $flag = '' === $flag ? '0' : $flag;

        if (!in_array($flag, ['0', '1'], true)) {
            throw new \InvalidArgumentException('MAIL_LIVE_TEST must be 0 or 1.');
        }

        $allowlistValue = is_string($env['MAIL_LIVE_ALLOWLIST'] ?? null) ? $env['MAIL_LIVE_ALLOWLIST'] : '';
        $allowlist = [];

        foreach (explode(',', $allowlistValue) as $candidate) {
            $candidate = strtolower(trim($candidate));

            if ('' === $candidate) {
                continue;
            }

            if (!MailAddress::isValid($candidate)) {
                throw new \InvalidArgumentException('MAIL_LIVE_ALLOWLIST must contain comma-separated email addresses.');
            }
            $allowlist[$candidate] = true;
        }

        $fixture = array_intersect_key($env, array_flip(['MAIL_TEST_SMTP_HOST', 'MAIL_TEST_SMTP_PORT', 'MAIL_TEST_SMTP_ENCRYPTION', 'MAIL_TEST_SMTP_USERS', 'DEV_NATIVE_MAILER_HOST']));

        return new self($mode, '1' === $flag, array_keys($allowlist), self::smtpTestEndpoint($env['MAIL_SINK_DSN'] ?? null), $fixture);
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp */
    public function admitsSmtpVerification(array $smtp): bool
    {
        // Initial verification cannot require an already activated account. Live staging access is an
        // explicit operator choice; all ordinary nonproduction verification stays at the configured sink.
        if ('prod' === $this->mode || ('staging' === $this->mode && $this->liveTest && [] !== $this->allowlist)) {
            return true;
        }

        foreach (['HOST', 'PORT', 'ENCRYPTION', 'USERS'] as $part) {
            if (array_key_exists('MAIL_TEST_SMTP_' . $part, $this->fixture) && '' !== $this->fixture['MAIL_TEST_SMTP_' . $part]) {
                return self::admitsFixtureEndpoint(
                    $smtp,
                    $this->fixture['MAIL_TEST_SMTP_HOST'] ?? null,
                    $this->fixture['MAIL_TEST_SMTP_PORT'] ?? null,
                    $this->fixture['MAIL_TEST_SMTP_ENCRYPTION'] ?? null,
                    $this->fixture['MAIL_TEST_SMTP_USERS'] ?? null,
                    $this->fixture['DEV_NATIVE_MAILER_HOST'] ?? null,
                );
            }
        }

        return null !== $this->smtpTestEndpoint
            && strtolower(trim($smtp['host'], '[]')) === $this->smtpTestEndpoint['host']
            && $smtp['port'] === $this->smtpTestEndpoint['port']
            && $smtp['encryption'] === $this->smtpTestEndpoint['encryption']
            && $smtp['username'] === $this->smtpTestEndpoint['username'];
    }

    /** Shared nonproduction persona contract; bounds never come from a saved account or a DSN.
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $endpoint
     */
    public static function admitsFixtureEndpoint(array $endpoint, mixed $host, mixed $port, mixed $encryption, mixed $users, mixed $nativeHost = null): bool
    {
        if (!is_string($host) || !is_string($port) || !ctype_digit($port) || strlen($port) > 5
            || (int) $port < 1 || (int) $port > 65535 || !in_array($encryption, ['none', 'starttls', 'tls'], true)
            || !is_string($users) || strlen($users) > 764) {
            return false;
        }

        // A private range alone is not authority: CI must independently discover this exact sink.
        if (!in_array($host, ['mailer', 'smtp4dev', 'localhost', '127.0.0.1', '::1', '[::1]'], true)
            && !($host === $nativeHost && false !== filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)
                && 1 === preg_match('/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/', $host))) {
            return false;
        }
        $identities = explode(',', $users);

        if (3 !== count($identities) || 3 !== count(array_unique(array_map(strtolower(...), $identities)))) {
            return false;
        }

        foreach ($identities as $identity) {
            if (!MailAddress::isValid($identity)) {
                return false;
            }
        }

        return $endpoint['host'] === $host && $endpoint['port'] === (int) $port
            && $endpoint['encryption'] === $encryption && in_array($endpoint['username'], $identities, true);
    }

    public function route(?MailAccount $account, ?string $recipient = null): string
    {
        if (in_array($this->mode, ['dev', 'minimal', 'e2e'], true)) {
            return self::SINK;
        }

        if ('prod' === $this->mode) {
            return $account instanceof MailAccount && $account->smtpActivated()
                ? self::ACCOUNT
                : self::ENVIRONMENT_BOOTSTRAP;
        }

        if (!$this->liveTest || !$account instanceof MailAccount || !$account->smtpActivated() || !$account->smtpReady() || null === $recipient) {
            return self::SINK;
        }

        return in_array(strtolower(trim($recipient)), $this->allowlist, true) ? self::ACCOUNT : self::SINK;
    }

    /** @return array{host:string,port:int,encryption:string,username:string}|null */
    private static function smtpTestEndpoint(mixed $dsn): ?array
    {
        if (!is_string($dsn) || '' === $dsn) {
            return null;
        }

        try {
            $parts = parse_url($dsn);
        } catch (\ValueError) {
            return null;
        }

        if (!is_array($parts) || !isset($parts['host'], $parts['scheme']) || '' === $parts['host']) {
            return null;
        }
        $scheme = strtolower($parts['scheme']);

        if (!in_array($scheme, ['smtp', 'smtps'], true)) {
            return null;
        }
        $port = $parts['port'] ?? ('smtps' === $scheme ? 465 : 25);
        parse_str($parts['query'] ?? '', $options);
        $requiredTls = $options['require_tls'] ?? '0';

        if (!is_string($requiredTls) || !in_array(strtolower($requiredTls), ['0', '1', 'false', 'true'], true) || $port < 1 || $port > 65535) {
            return null;
        }

        return [
            'host'       => strtolower(trim($parts['host'], '[]')),
            'port'       => $port,
            'encryption' => 'smtps' === $scheme ? 'tls' : (in_array(strtolower($requiredTls), ['1', 'true'], true) ? 'starttls' : 'none'),
            'username'   => rawurldecode($parts['user'] ?? ''),
        ];
    }
}
