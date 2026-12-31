<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\SmtpConnectionVerifier;
use Psr\Log\NullLogger;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mailer\Transport\Smtp\Stream\SocketStream;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

final readonly class SmtpHandshakeVerifier implements SmtpConnectionVerifier
{
    public function __construct(private EventDispatcherInterface $events)
    {
    }

    public function verify(string $host, int $port, string $encryption, string $username, string $password): array
    {
        $probe = new TrackedSmtpHandshake($host, $port, 'tls' === $encryption, $this->events);
        $probe->setAutoTls('starttls' === $encryption);
        $probe->setRequireTls('starttls' === $encryption);

        if ('' !== $username) {
            $probe->setUsername($username);
            $probe->setPassword($password);
        }
        $stream = $probe->getStream();

        if ($stream instanceof SocketStream) {
            $stream->setTimeout(10.0);
        }
        $error = null;

        try {
            $probe->start();

            if (!$probe->ehloSucceeded()) {
                $probe->failAt('ehlo');

                throw new \RuntimeException('EHLO was not accepted.');
            }

            if ('' !== $username && !$probe->authSucceeded()) {
                $probe->failAt('auth');

                throw new \RuntimeException('AUTH was not negotiated.');
            }

            if ('tls' === $encryption) {
                $probe->passTls();
            }
            $probe->executeCommand("RSET\r\n", [250]);
        } catch (\Throwable) {
            $error = $probe->errorCode($encryption);
        } finally {
            try {
                $probe->stop();
            } catch (\Throwable) {
                // QUIT occurs after the verification result and carries no user data.
            }
        }
        $stages = $probe->stages($username, $encryption);

        return ['stages' => $stages, 'errorCode' => $error];
    }
}

/** Records only protocol stage names and outcomes; SMTP command text and responses are never retained. */
final class TrackedSmtpHandshake extends EsmtpTransport
{
    private string $stage = 'connect';
    private bool $connect = false;
    private bool $ehlo = false;
    private bool $tls = false;
    private bool $auth = false;
    private bool $authAttempted = false;
    private bool $startTlsAccepted = false;
    private bool $rset = false;
    private ?string $failed = null;

    public function __construct(string $host, int $port, bool $tls, EventDispatcherInterface $events)
    {
        parent::__construct($host, $port, $tls, $events, new NullLogger());
    }

    public function start(): void
    {
        $this->stage = 'connect';

        try {
            parent::start();
            $this->connect = true;
        } catch (\Throwable $exception) {
            $this->failed ??= \in_array($this->stage, ['ehlo', 'tls', 'auth', 'rset'], true) ? $this->stage : 'connect';

            throw $exception;
        }
    }

    public function executeCommand(string $command, array $codes): string
    {
        $upper = strtoupper($command);

        if (str_starts_with($upper, 'EHLO ')) {
            $this->connect = true;
            $this->stage = 'ehlo';
        } elseif (str_starts_with($upper, 'STARTTLS')) {
            $this->stage = 'tls';
        } elseif (str_starts_with($upper, 'AUTH ')) {
            $this->stage = 'auth';
            $this->authAttempted = true;
        } elseif (str_starts_with($upper, 'RSET')) {
            $this->stage = 'rset';
        }
        // EsmtpTransport answers its own HELO with a nested EHLO and AUTH; the outer
        // reply must not overwrite the stage results recorded by those nested commands.
        $stage = $this->stage;

        try {
            $response = parent::executeCommand($command, $codes);
            match ($stage) {
                'ehlo'  => $this->markEhlo(),
                'tls'   => $this->startTlsAccepted = 220 === (int) substr(trim($response), 0, 3),
                'auth'  => $this->auth = 235 === (int) substr(trim($response), 0, 3),
                'rset'  => $this->rset = true,
                default => null,
            };

            return $response;
        } catch (\Throwable $exception) {
            $this->failed = $this->stage;

            throw $exception;
        }
    }

    /** @return list<array{name:string,status:string}> */
    public function stages(string $username, string $encryption): array
    {
        return [
            ['name' => 'connect', 'status' => $this->connect ? 'passed' : ('connect' === $this->failed ? 'failed' : 'skipped')],
            ['name' => 'ehlo', 'status' => $this->ehlo ? 'passed' : ('ehlo' === $this->failed ? 'failed' : 'skipped')],
            ['name' => 'tls', 'status' => 'none' === $encryption ? 'skipped' : ($this->tls ? 'passed' : ('tls' === $this->failed || ('starttls' === $encryption && $this->ehlo) || ('tls' === $encryption && 'connect' === $this->failed) ? 'failed' : 'skipped'))],
            ['name' => 'auth', 'status' => '' === $username ? 'skipped' : ($this->auth ? 'passed' : ('auth' === $this->failed || $this->connect ? 'failed' : 'skipped'))],
            ['name' => 'rset', 'status' => $this->rset ? 'passed' : ('rset' === $this->failed ? 'failed' : 'skipped')],
        ];
    }

    public function errorCode(string $encryption): string
    {
        if ('auth' === $this->failed || ($this->authAttempted && !$this->auth)) {
            return 'auth_failed';
        }

        if (('tls' === $encryption && 'connect' === $this->failed) || ('starttls' === $encryption && $this->ehlo && !$this->tls)) {
            return 'tls_failed';
        }

        return match ($this->failed) {
            'ehlo'  => 'ehlo_failed',
            'tls'   => 'tls_failed',
            'rset'  => 'rset_failed',
            default => 'connect_failed',
        };
    }

    public function ehloSucceeded(): bool
    {
        return $this->ehlo;
    }

    public function authSucceeded(): bool
    {
        return $this->auth;
    }

    public function failAt(string $stage): void
    {
        $this->failed = $stage;
    }

    public function passTls(): void
    {
        $this->tls = true;
    }

    private function markEhlo(): void
    {
        $this->ehlo = true;

        if ($this->startTlsAccepted) {
            $this->tls = true;
            $this->startTlsAccepted = false;
        }
    }
}
