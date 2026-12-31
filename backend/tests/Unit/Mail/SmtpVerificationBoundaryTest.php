<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SmtpConnectionVerifier;
use App\Core\Mail\Application\VerifyMailAccountSmtp;
use App\Core\Mail\Domain\MailAccount;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\DataProviderExternal;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class SmtpVerificationBoundaryTest extends TestCase
{
    /** @return iterable<string, array{string, string, bool, array<string,string>}> */
    public static function policies(): iterable
    {
        foreach (['dev', 'minimal', 'e2e', 'staging'] as $mode) {
            yield $mode . ' restored foreign endpoint' => [$mode, 'smtp://sink:1025', false, []];

            yield $mode . ' explicitly pinned endpoint' => [$mode, 'smtp://operator@SMTP.production.example:587?require_tls=true', true, []];
        }

        yield 'missing sink' => ['dev', '', false, []];

        yield 'wrong port' => ['dev', 'smtp://operator@smtp.production.example:25?require_tls=true', false, []];

        yield 'wrong username' => ['dev', 'smtp://another@smtp.production.example:587?require_tls=true', false, []];

        yield 'wrong encryption' => ['dev', 'smtp://operator@smtp.production.example:587', false, []];

        yield 'unsupported sink' => ['dev', 'null://null', false, []];

        yield 'live flag cannot override dev sink' => ['dev', 'smtp://sink:1025', false, ['MAIL_LIVE_TEST' => '1', 'MAIL_LIVE_ALLOWLIST' => 'allowed@example.test']];

        yield 'live staging without recipients is unavailable' => ['staging', 'smtp://sink:1025', false, ['MAIL_LIVE_TEST' => '1']];

        yield 'explicit live staging remains usable' => ['staging', 'smtp://sink:1025', true, ['MAIL_LIVE_TEST' => '1', 'MAIL_LIVE_ALLOWLIST' => 'allowed@example.test']];

        yield 'production initial verification needs no prior activation' => ['prod', '', true, []];

        yield 'production ignores malformed persona bounds' => ['prod', '', true, ['MAIL_TEST_SMTP_USERS' => 'malformed']];

        yield 'explicit live staging ignores malformed persona bounds' => ['staging', '', true, ['MAIL_LIVE_TEST' => '1', 'MAIL_LIVE_ALLOWLIST' => 'allowed@example.test', 'MAIL_TEST_SMTP_USERS' => 'malformed']];
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp
     * @param array<string,string> $bounds
     */
    #[DataProviderExternal(MailRoutePolicyTest::class, 'fixtureBounds')]
    public function testPersonaBoundsBeforeVaultAndConnector(string $mode, array $smtp, array $bounds, bool $allowed): void
    {
        $policy = MailRoutePolicy::fromEnvironment([
            'DOCKER_MODE' => $mode,
            // Matching the legacy DSN cannot rescue invalid persona bounds.
            'MAIL_SINK_DSN'             => 'smtp://admin%40example.test@mailer:1025',
            'MAIL_TEST_SMTP_HOST'       => $bounds['host'],
            'MAIL_TEST_SMTP_PORT'       => $bounds['port'],
            'MAIL_TEST_SMTP_ENCRYPTION' => $bounds['encryption'],
            'MAIL_TEST_SMTP_USERS'      => $bounds['users'],
            'DEV_NATIVE_MAILER_HOST'    => $bounds['nativeHost'],
        ]);
        $this->assertVerification($smtp, $policy, $allowed);
    }

    /** @param array<string,string> $extra */
    #[DataProvider('policies')]
    public function testPolicyRunsBeforeOpeningSavedCredentialsOrConnecting(string $mode, string $sink, bool $allowed, array $extra): void
    {
        $policy = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode, 'MAIL_SINK_DSN' => $sink] + $extra);
        $this->assertVerification(['host' => 'smtp.production.example', 'port' => 587, 'encryption' => 'starttls', 'username' => 'operator', 'password' => 'synthetic-ciphertext'], $policy, $allowed);
    }

    /** @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp */
    private function assertVerification(array $smtp, MailRoutePolicy $policy, bool $allowed): void
    {
        $account = MailAccount::create('Synthetic', 'Sender', $smtp, ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null], new \DateTimeImmutable('2031-03-01T00:00:00Z'), 'admin');

        // A restored account can already be verified; that flag cannot authorize foreign network access.
        if (!$allowed) {
            $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        } else {
            self::assertFalse($account->smtpActivated());
        }
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $vault = self::createMock(MailCredentialVault::class);
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $vault->expects($allowed ? self::once() : self::never())->method('open')->with('synthetic-ciphertext')->willReturn('synthetic-plain-secret');
        $verifier->expects($allowed ? self::once() : self::never())->method('verify')
            ->with($smtp['host'], $smtp['port'], $smtp['encryption'], $smtp['username'], 'synthetic-plain-secret')
            ->willReturn(['stages' => [['name' => 'connect', 'status' => 'passed']], 'errorCode' => null]);
        $result = new VerifyMailAccountSmtp($accounts, $vault, $verifier, $policy)->verify(1);
        self::assertSame($allowed, $result['verified']);
        self::assertSame($allowed ? null : 'test_endpoint_unavailable', $result['errorCode']);
        self::assertSame($allowed ? [['name' => 'connect', 'status' => 'passed']] : [], $result['stages']);
        self::assertStringNotContainsString('synthetic-plain-secret', json_encode($result, JSON_THROW_ON_ERROR));
    }
}
