<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Domain\MailAddress;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailRoutePolicyTest extends TestCase
{
    public const array FIXTURE = ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => 'admin@example.test', 'password' => 'synthetic-ciphertext'];
    public const array BOUNDS = ['host' => 'mailer', 'port' => '1025', 'encryption' => 'none', 'users' => 'admin@example.test,editorial@example.test,contact@example.test', 'nativeHost' => ''];

    private const array SMTP = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp-user', 'password' => null];
    private const array IMAP = ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null];

    public function testMaximumThreeValidIdentitiesFitThe764ByteBound(): void
    {
        $domain = str_repeat('b', 63) . '.' . str_repeat('c', 63) . '.' . str_repeat('d', 53) . '.invalid';
        $identities = array_map(static fn (string $local): string => str_repeat($local, 64) . '@' . $domain, ['a', 'b', 'c']);

        foreach ($identities as $identity) {
            self::assertSame(254, strlen($identity));
            self::assertTrue(MailAddress::isValid($identity));
        }
        $users = implode(',', $identities);
        self::assertSame(764, strlen($users));
        $endpoint = ['username' => $identities[0]] + self::FIXTURE;
        self::assertTrue(MailRoutePolicy::admitsFixtureEndpoint($endpoint, 'mailer', '1025', 'none', $users));
        // Three valid addresses cannot exceed 764 bytes (3 * 254 + 2 separators).
        // Keep the early aggregate bound as well as each address's own validation.
        self::assertFalse(MailRoutePolicy::admitsFixtureEndpoint($endpoint, 'mailer', '1025', 'none', $users . 'x'));
    }

    #[DataProvider('modeRoutes')]
    public function testEveryModeHasItsRequiredDefaultRoute(string $mode, string $expected): void
    {
        $policy = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode]);
        self::assertSame($expected, $policy->route($this->activatedAccount()));
    }

    /** @return iterable<string, array{string,string}> */
    public static function modeRoutes(): iterable
    {
        yield 'production' => ['prod', MailRoutePolicy::ACCOUNT];

        yield 'staging without opt-in' => ['staging', MailRoutePolicy::SINK];

        yield 'development' => ['dev', MailRoutePolicy::SINK];

        yield 'minimal' => ['minimal', MailRoutePolicy::SINK];

        yield 'end-to-end' => ['e2e', MailRoutePolicy::SINK];
    }

    public function testStagingRequiresAnActivatedVerifiedAccountAndAnExactNormalizedRecipient(): void
    {
        $policy = MailRoutePolicy::fromEnvironment([
            'DOCKER_MODE'         => 'staging',
            'MAIL_LIVE_TEST'      => '1',
            'MAIL_LIVE_ALLOWLIST' => ' Operator@Example.org ,ops@example.net ',
        ]);
        $account = $this->activatedAccount();

        self::assertSame(MailRoutePolicy::ACCOUNT, $policy->route($account, 'operator@example.org'));
        self::assertSame(MailRoutePolicy::SINK, $policy->route($account, 'operator@example.org.attacker.test'));
        self::assertSame(MailRoutePolicy::SINK, $policy->route($account, 'prefix-operator@example.org'));
        self::assertSame(MailRoutePolicy::SINK, $policy->route($account, 'other@example.org'));
        self::assertSame(MailRoutePolicy::SINK, $policy->route(null, 'operator@example.org'));

        $edited = self::SMTP;
        $edited['host'] = 'smtp-new.example.test';
        $account->update(1, 'Mailbox', 'Sender', $edited, self::IMAP, new \DateTimeImmutable(), 'admin');
        self::assertSame(MailRoutePolicy::SINK, $policy->route($account, 'operator@example.org'));
    }

    public function testProductionIgnoresLiveFlagsAndKeepsActivatedButInvalidAccountOnAccountRoute(): void
    {
        $policy = MailRoutePolicy::fromEnvironment([
            'DOCKER_MODE'         => 'prod',
            'MAIL_LIVE_TEST'      => 'not-a-flag',
            'MAIL_LIVE_ALLOWLIST' => 'malformed',
        ]);
        $account = $this->activatedAccount();
        $edited = self::SMTP;
        $edited['host'] = 'smtp-new.example.test';
        $account->update(1, 'Mailbox', 'Sender', $edited, self::IMAP, new \DateTimeImmutable(), 'admin');

        self::assertSame(MailRoutePolicy::ACCOUNT, $policy->route($account, 'anyone@example.org'));
        self::assertSame(MailRoutePolicy::ENVIRONMENT_BOOTSTRAP, $policy->route(null, 'anyone@example.org'));
    }

    public function testInvalidModeFailsWithTheVariableName(): void
    {
        try {
            MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'production']);
            self::fail('Invalid DOCKER_MODE must be rejected.');
        } catch (\InvalidArgumentException $exception) {
            self::assertStringContainsString('DOCKER_MODE', $exception->getMessage());
        }
    }

    /** @return iterable<string, array{string,array{host:string,port:int,encryption:string,username:string,password:?string},array<string,string>,bool}> */
    public static function fixtureBounds(): iterable
    {
        $cases = [];

        foreach (explode(',', self::BOUNDS['users']) as $user) {
            $cases['exact ' . $user] = [['username' => $user], [], true];
        }

        foreach (['host' => 'smtp.production.example', 'port' => 587, 'encryption' => 'tls', 'username' => 'other@example.test'] as $key => $value) {
            $cases['mismatched ' . $key] = [[$key => $value], [], false];
        }

        foreach (['host', 'port', 'encryption', 'users'] as $key) {
            $cases['missing ' . $key] = [[], [$key => ''], false];
        }

        foreach (['0', '65536', '-1', '1e3', '1025x'] as $port) {
            $cases['invalid port ' . $port] = [[], ['port' => $port], false];
        }

        foreach (['admin@example.test', self::BOUNDS['users'] . ',fourth@example.test', 'admin@example.test,ADMIN@example.test,contact@example.test', 'admin@example.test,,contact@example.test', '*,editorial@example.test,contact@example.test', 'admin@example.test, editorial@example.test,contact@example.test', "admin@example.test,editorial@example.test,contact@example.test\r\n", str_repeat('a', 765)] as $i => $users) {
            $cases['malformed users ' . $i] = [[], ['users' => $users], false];
        }

        foreach (['admin@example.test.attacker.test', 'prefix-admin@example.test', 'ADMIN@example.test'] as $user) {
            $cases['nonexact ' . $user] = [['username' => $user], [], false];
        }

        foreach (['smtp.production.example', '192.168.1.20', 'mailer.attacker.test', '*.example.test'] as $host) {
            $cases['unowned host ' . $host] = [['host' => $host], ['host' => $host], false];
        }
        $cases['discovered CI host'] = [['host' => '172.19.0.4'], ['host' => '172.19.0.4', 'nativeHost' => '172.19.0.4'], true];
        $cases['foreign private CI host'] = [['host' => '172.19.0.5'], ['host' => '172.19.0.5', 'nativeHost' => '172.19.0.4'], false];
        $cases['discovered public host'] = [['host' => '203.0.113.8'], ['host' => '203.0.113.8', 'nativeHost' => '203.0.113.8'], false];

        foreach (['starttls', 'tls'] as $encryption) {
            $cases['exact ' . $encryption] = [['encryption' => $encryption], ['encryption' => $encryption], true];
        }

        foreach (['smtp4dev', 'localhost', '127.0.0.1', '::1'] as $host) {
            $cases['known sink ' . $host] = [['host' => $host], ['host' => $host], true];
        }

        foreach (['dev', 'minimal', 'e2e', 'staging'] as $mode) {
            foreach ($cases as $name => [$endpoint, $bounds, $admitted]) {
                yield $mode . ' ' . $name => [$mode, $endpoint + self::FIXTURE, $bounds + self::BOUNDS, $admitted];
            }
        }
    }

    public function testLegacyAnonymousSmtpAndPersonaModeKeepSinkRouting(): void
    {
        $policy = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev', 'MAIL_SINK_DSN' => 'smtp://mailer:1025']);
        self::assertTrue($policy->admitsSmtpVerification(['username' => '', 'password' => null] + self::FIXTURE));
        self::assertFalse($policy->admitsSmtpVerification(self::FIXTURE));
        $persona = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'staging', 'MAIL_TEST_SMTP_HOST' => 'mailer', 'MAIL_TEST_SMTP_PORT' => '1025', 'MAIL_TEST_SMTP_ENCRYPTION' => 'none', 'MAIL_TEST_SMTP_USERS' => self::BOUNDS['users']]);
        self::assertSame(MailRoutePolicy::SINK, $persona->route($this->activatedAccount(), 'admin@example.test'));
    }

    /** @return iterable<string,array{array<string,mixed>}> */
    public static function malformedFixtureInputs(): iterable
    {
        yield 'null input' => [['MAIL_TEST_SMTP_USERS' => null]];

        yield 'array input' => [['MAIL_TEST_SMTP_USERS' => ['admin@example.test']]];

        yield 'integer port' => [['MAIL_TEST_SMTP_PORT' => 1025]];

        yield 'boolean host' => [['MAIL_TEST_SMTP_HOST' => true]];
    }

    /** @param array<string,mixed> $fixture */
    #[DataProvider('malformedFixtureInputs')]
    public function testMalformedPersonaInputsCannotFallBackToMatchingDsn(array $fixture): void
    {
        $policy = MailRoutePolicy::fromEnvironment($fixture + ['DOCKER_MODE' => 'dev', 'MAIL_SINK_DSN' => 'smtp://admin%40example.test@mailer:1025']);
        self::assertFalse($policy->admitsSmtpVerification(self::FIXTURE));
    }

    private function activatedAccount(): MailAccount
    {
        $account = MailAccount::create('Mailbox', 'Sender', self::SMTP, self::IMAP, new \DateTimeImmutable(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());

        return $account;
    }
}
