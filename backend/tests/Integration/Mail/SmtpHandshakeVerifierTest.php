<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Infrastructure\Transport\SmtpHandshakeVerifier;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\EventDispatcher\EventDispatcher;

#[Group('critical')]
final class SmtpHandshakeVerifierTest extends TestCase
{
    public function testVerificationCompletesEhloAndRsetWithoutData(): void
    {
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        self::assertMatchesRegularExpression('/^PORT=\d+/', $portLine);
        $port = (int) substr(trim($portLine), 5);

        try {
            $result = new SmtpHandshakeVerifier(new EventDispatcher())->verify('127.0.0.1', $port, 'none', '', '');
            self::assertNull($result['errorCode']);
            self::assertSame(['passed', 'passed', 'skipped', 'skipped', 'passed'], array_column($result['stages'], 'status'));
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringContainsString('COMMANDS=EHLO,RSET,QUIT', $commands);
            self::assertStringNotContainsString('DATA', $commands);
        } finally {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }

    public function testAuthenticationFailureIsReportedAsAuthFailureAndNeverData(): void
    {
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php', 'auth-fail'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        $port = (int) substr(trim($portLine), 5);

        try {
            $result = new SmtpHandshakeVerifier(new EventDispatcher())->verify('127.0.0.1', $port, 'none', 'test-user', 'bad-password');
            self::assertSame('auth_failed', $result['errorCode'], json_encode($result, JSON_THROW_ON_ERROR));
            self::assertSame('failed', $result['stages'][3]['status']);
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringNotContainsString('DATA', $commands);
        } finally {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }

    public function testAcceptedAuthenticationPassesAlthoughTheTransportWrapsEhloInHelo(): void
    {
        // EsmtpTransport answers its own HELO with a nested EHLO and AUTH (#1668): the outer reply must not undo AUTH.
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php', 'auth-ok'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        $port = (int) substr(trim($portLine), 5);

        try {
            $result = new SmtpHandshakeVerifier(new EventDispatcher())->verify('127.0.0.1', $port, 'none', 'persona@example.invalid', 'synthetic-password');
            self::assertNull($result['errorCode'], json_encode($result, JSON_THROW_ON_ERROR));
            self::assertSame(['passed', 'passed', 'skipped', 'passed', 'passed'], array_column($result['stages'], 'status'));
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringContainsString('COMMANDS=EHLO,AUTH,RSET,QUIT', $commands);
        } finally {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }

    public function testRequiredStartTlsUnavailableIsReportedAsTlsFailure(): void
    {
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        $port = (int) substr(trim($portLine), 5);

        try {
            $result = new SmtpHandshakeVerifier(new EventDispatcher())->verify('127.0.0.1', $port, 'starttls', '', '');
            self::assertSame('tls_failed', $result['errorCode']);
            self::assertSame('failed', $result['stages'][2]['status']);
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringNotContainsString('DATA', $commands);
        } finally {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }
    public function testUntrustedTlsCertificateIsRejectedWithoutSending(): void
    {
        $process = proc_open([PHP_BINARY, dirname(__DIR__, 2) . '/Support/fake-smtp-handshake.php', 'self-signed-tls'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        self::assertIsResource($process);
        $portLine = fgets($pipes[1]);
        self::assertIsString($portLine);
        $port = (int) substr(trim($portLine), 5);

        try {
            $result = new SmtpHandshakeVerifier(new EventDispatcher())->verify('127.0.0.1', $port, 'tls', 'synthetic-user', 'synthetic-password');
            self::assertSame('tls_failed', $result['errorCode']);
            self::assertSame('failed', $result['stages'][2]['status']);
            self::assertNotSame('passed', $result['stages'][3]['status']);
            $commands = stream_get_contents($pipes[1]);
            self::assertIsString($commands);
            self::assertStringNotContainsString('DATA', $commands);
            self::assertStringNotContainsString('AUTH', $commands);
        } finally {
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_terminate($process);
            proc_close($process);
        }
    }

}
