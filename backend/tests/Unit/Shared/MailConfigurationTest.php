<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\MailConfiguration;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailConfigurationTest extends TestCase
{
    private const array VALID = [
        'MAILER_DSN'                => 'smtp://user:canary-password-7f3a@mail.example.org:587',
        'MAIL_FROM_ADDRESS'         => 'noreply@example.org',
        'MAIL_BOUNCE_ADDRESS'       => '',
        'MAIL_PUBLIC_REPLY_ADDRESS' => 'hello@example.org',
        'MAIL_CLAIM_TIMEOUT'        => '600',
    ];

    public function testValidConfigurationKeepsValuesAndExposesOnlyTheScheme(): void
    {
        $configuration = MailConfiguration::fromEnvironment(self::VALID, 'prod');
        self::assertSame('smtp', $configuration->scheme());
        self::assertSame('noreply@example.org', $configuration->fromAddress);
        self::assertSame('', $configuration->bounceAddress);
        self::assertSame('hello@example.org', $configuration->publicReplyAddress);
        self::assertSame(600, $configuration->claimTimeout);
        self::assertSame('smtps', MailConfiguration::fromEnvironment(['MAILER_DSN' => 'smtps://user:pw@mail.example.org:465?verify_peer=0'] + self::VALID, 'prod')->scheme(), 'Transport options the Mailer accepts pass.');
    }

    public function testTheClaimTimeoutMustStayBelowTheRedeliveryTimeout(): void
    {
        $configuration = MailConfiguration::fromEnvironment(['MAIL_CLAIM_TIMEOUT' => '1800'] + self::VALID, 'prod', 1801);
        self::assertSame(1800, $configuration->claimTimeout);
        self::assertSame(1801, $configuration->redeliverTimeout);

        try {
            MailConfiguration::fromEnvironment(['MAIL_CLAIM_TIMEOUT' => '1800'] + self::VALID, 'test', 1800);
            self::fail('A claim timeout equal to the redelivery timeout must be refused.');
        } catch (\InvalidArgumentException $exception) {
            self::assertStringStartsWith('MAIL_CLAIM_TIMEOUT must stay below the Messenger redelivery timeout of 1800 s', $exception->getMessage());
        }
    }

    public function testTheNullSinkAndAnEmptyDsnAreAllowedOutsideProd(): void
    {
        self::assertSame('null', MailConfiguration::fromEnvironment(['MAILER_DSN' => 'null://null'] + self::VALID, 'test')->scheme());
        self::assertSame('', MailConfiguration::fromEnvironment(['MAILER_DSN' => ''] + self::VALID, 'dev')->scheme());
    }

    /**
     * @param array<string, mixed> $overrides
     * @param non-empty-string     $variable
     */
    #[DataProvider('invalidEnvironments')]
    public function testInvalidValuesNameOnlyTheVariable(array $overrides, string $variable, string $environment = 'prod'): void
    {
        try {
            MailConfiguration::fromEnvironment($overrides + self::VALID, $environment);
            self::fail('Expected an exception for ' . $variable);
        } catch (\InvalidArgumentException $exception) {
            self::assertStringStartsWith($variable, $exception->getMessage());

            foreach ($overrides as $value) {
                if (\is_string($value) && '' !== $value) {
                    self::assertStringNotContainsString($value, $exception->getMessage());
                }
            }
            self::assertStringNotContainsString('canary', $exception->getMessage());
        }
    }

    /** @return iterable<string, array{array<string, mixed>, non-empty-string, 2?: string}> */
    public static function invalidEnvironments(): iterable
    {
        yield 'null sink in prod' => [['MAILER_DSN' => 'null://null'], 'MAILER_DSN'];

        yield 'empty DSN in prod' => [['MAILER_DSN' => ''], 'MAILER_DSN'];

        yield 'missing DSN in prod' => [['MAILER_DSN' => null], 'MAILER_DSN'];

        yield 'unknown scheme' => [['MAILER_DSN' => 'http://canary-host.invalid'], 'MAILER_DSN', 'dev'];

        yield 'scheme only' => [['MAILER_DSN' => 'smtp:'], 'MAILER_DSN'];

        yield 'uppercase scheme the Mailer refuses' => [['MAILER_DSN' => 'SMTP://canary-host.invalid:25'], 'MAILER_DSN'];

        yield 'sendmail is not supported (no SMTP start check in the worker)' => [['MAILER_DSN' => 'sendmail://default'], 'MAILER_DSN'];

        yield 'sendmail without host' => [['MAILER_DSN' => 'sendmail://'], 'MAILER_DSN'];

        yield 'sendmail command the factory refuses (its message would echo the command)' => [['MAILER_DSN' => 'sendmail://default?command=review-canary-secret'], 'MAILER_DSN'];

        yield 'option of the wrong type (TypeError in the factory)' => [['MAILER_DSN' => 'smtp://canary-host.invalid?source_ip[]=bad'], 'MAILER_DSN'];

        yield 'scheme without host' => [['MAILER_DSN' => 'smtp://'], 'MAILER_DSN'];

        yield 'port out of range' => [['MAILER_DSN' => 'smtp://user:canary-pw-1@mail.example.org:99999'], 'MAILER_DSN'];

        yield 'port zero' => [['MAILER_DSN' => 'smtps://mail.example.org:0'], 'MAILER_DSN'];

        yield 'unparsable DSN' => [['MAILER_DSN' => 'smtp://canary-host.invalid:not-a-port'], 'MAILER_DSN', 'test'];

        yield 'sender missing' => [['MAIL_FROM_ADDRESS' => ''], 'MAIL_FROM_ADDRESS'];

        yield 'sender with CRLF' => [['MAIL_FROM_ADDRESS' => "a@example.org\r\nBcc: b@example.org"], 'MAIL_FROM_ADDRESS'];

        yield 'sender list' => [['MAIL_FROM_ADDRESS' => 'a@example.org, b@example.org'], 'MAIL_FROM_ADDRESS'];

        yield 'bounce with LF' => [['MAIL_BOUNCE_ADDRESS' => "bounce@example.org\n"], 'MAIL_BOUNCE_ADDRESS'];

        yield 'reply address invalid' => [['MAIL_PUBLIC_REPLY_ADDRESS' => 'not-an-address'], 'MAIL_PUBLIC_REPLY_ADDRESS'];

        yield 'claim timeout zero' => [['MAIL_CLAIM_TIMEOUT' => '0'], 'MAIL_CLAIM_TIMEOUT'];

        yield 'claim timeout negative' => [['MAIL_CLAIM_TIMEOUT' => '-5'], 'MAIL_CLAIM_TIMEOUT'];

        yield 'claim timeout text' => [['MAIL_CLAIM_TIMEOUT' => 'ten'], 'MAIL_CLAIM_TIMEOUT', 'test'];

        yield 'claim timeout just above the redelivery timeout' => [['MAIL_CLAIM_TIMEOUT' => '3601'], 'MAIL_CLAIM_TIMEOUT'];

        yield 'claim timeout above the redelivery timeout' => [['MAIL_CLAIM_TIMEOUT' => '7200'], 'MAIL_CLAIM_TIMEOUT'];
    }
}
