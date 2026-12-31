<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\InitialMailRecipients;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Presentation\Console\MailCheckCommand;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorRouting;
use App\Core\Site\Infrastructure\Persistence\CheckOperatorMail;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Console\Tester\CommandTester;

#[Group('critical')]
final class ProductionMailTest extends TestCase
{
    public function testReservedDomainsFailOnlyInProductionAndNeverPrintValues(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willThrowException(new \RuntimeException('private connection'));
        $mail = new MailConfiguration('smtp://mailer:1025', 'private@Example.COM', 'private@sub.example.net', 'private@example.org', 600);
        $command = $this->command($mail, $site);
        self::assertSame(1, $command->execute(['--environment-only' => true]));
        self::assertStringContainsString('MAIL_FROM_ADDRESS, MAIL_BOUNCE_ADDRESS, MAIL_PUBLIC_REPLY_ADDRESS', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('cannot read operator', $command->getDisplay());
        self::assertStringContainsString('MAIL_FROM_ADDRESS, MAIL_BOUNCE_ADDRESS, MAIL_PUBLIC_REPLY_ADDRESS', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());

        foreach (['staging', 'dev', 'e2e'] as $mode) {
            self::assertSame(0, $this->command($mail, $site, $mode)->execute([]));
        }
    }

    public function testUnreadableOperatorFailsEvenWithValidEnvironmentAddresses(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willThrowException(new \RuntimeException('private connection'));
        $command = $this->command(new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600), $site);
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('cannot read operator', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());
        self::assertStringNotContainsString('configuration OK', $command->getDisplay());
    }

    public function testProductionStartsWithNoRoutesAndUsesEnvironmentTransport(): void
    {
        $rules = OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml');
        $operator = $this->seed($rules, 'prod');
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $mail = new MailConfiguration('smtp://mailer:1025', 'private@notexample.com', 'private@bounce.test', 'private@company.org', 600);
        $routing = (new GetOperatorMailRouting($site, $mail))();
        self::assertNotNull($routing);
        self::assertSame([[], [], []], [$routing->contactRecipients, $routing->systemRecipients, $routing->moderationRecipients]);
        self::assertSame([$mail->fromAddress, $mail->bounceAddress, $mail->publicReplyAddress], [$routing->fromAddress, $routing->bounceAddress, $routing->publicReplyAddress]);
        $command = $this->command($mail, $site);
        self::assertSame(1, $command->execute([]));
        self::assertStringNotContainsString('configuration OK', $command->getDisplay());
        self::assertStringContainsString('MAIL_BOUNCE_ADDRESS uses a .test domain', $command->getDisplay());
        self::assertStringContainsString('contactRecipients, systemRecipients, moderationRecipients missing', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());

        $operator->changeRouting($rules, new OperatorRouting(['a@company.org', 'private@sub.invalid'], ['b@company.org'], 'a@company.org', 'b@company.org', 'c@company.org', ['d@company.org']));
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('contactRecipients uses a reserved domain', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());
    }

    public function testFirstDeploymentRequiresExplicitDestinationsBeforeSeeding(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willThrowException(new \RuntimeException());
        $mail = new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600);
        $options = ['--environment-only' => true, '--first-install' => true];
        $command = $this->command($mail, $site);
        self::assertSame(0, $command->execute(['--environment-only' => true]));
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('MAIL_INITIAL_CONTACT_RECIPIENT, MAIL_INITIAL_SYSTEM_RECIPIENT', $command->getDisplay());
        $command = $this->command($mail, $site, initial: new InitialMailRecipients('private@sub.invalid', "private@company.org\n"));
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('MAIL_INITIAL_CONTACT_RECIPIENT uses a reserved domain', $command->getDisplay());
        self::assertStringContainsString('MAIL_INITIAL_SYSTEM_RECIPIENT', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());
    }

    public function testWorkerChecksStoredRoutingWithoutRequiringFirstInstallSettings(): void
    {
        $mail = new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600);
        $options = ['--worker-startup' => true];
        $rules = OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml');

        foreach ([
            [null, null],
            [$this->seed($rules, 'staging'), 'bounceAddress'],
            [$this->seed($rules, 'prod'), 'systemRecipients'],
            [$this->seed($rules, 'prod', new InitialMailRecipients('contact@company.org', 'security@company.org')), null],
        ] as [$operator, $field]) {
            $site = self::createStub(SiteRepository::class);
            $site->method('operator')->willReturn($operator);
            $command = $this->command($mail, $site);
            self::assertSame(0, $command->execute($options));
            self::assertStringNotContainsString('invalid:', $command->getDisplay());
            self::assertStringNotContainsString('@', $command->getDisplay());

            if (null !== $field) {
                self::assertStringContainsString('Mail configuration notice:', $command->getDisplay());
                self::assertStringContainsString($field, $command->getDisplay());
            }
        }

        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($this->seed($rules, 'prod'));
        $command = $this->command(new MailConfiguration('smtp://mailer:1025', 'private@example.com', '', '', 600), $site);
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('invalid: MAIL_FROM_ADDRESS', $command->getDisplay());
        self::assertStringNotContainsString('@', $command->getDisplay());
    }

    public function testFirstInstallAllowsAnUnseededDatabaseButChecksRetainedRouting(): void
    {
        $mail = new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600);
        $initial = new InitialMailRecipients('contact@company.org', 'security@company.org');
        $options = ['--first-install' => true];
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn(null);
        $command = $this->command($mail, $site, initial: $initial);
        self::assertSame(0, $command->execute($options));
        self::assertSame(1, $command->execute([]));

        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($this->seed(OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml'), 'staging'));
        $command = $this->command($mail, $site, initial: $initial);
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('contactRecipients', $command->getDisplay());
        self::assertStringNotContainsString('@', $command->getDisplay());

        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willThrowException(new \RuntimeException('private connection'));
        $command = $this->command($mail, $site, initial: $initial);
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('cannot read operator', $command->getDisplay());
        self::assertStringNotContainsString('private', $command->getDisplay());
    }

    public function testFirstInstallDoesNotCreateSqliteBeforeBackupAndOnlyToleratesAMissingTable(): void
    {
        $path = sys_get_temp_dir() . '/missing-' . bin2hex(random_bytes(12)) . '.sqlite';
        $mail = new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600);
        $initial = new InitialMailRecipients('contact@company.org', 'security@company.org');
        $options = ['--first-install' => true];
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willThrowException(new \RuntimeException());
        $file = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'path' => $path]);
        self::assertSame(0, $this->command($mail, $site, initial: $initial, connection: $file)->execute($options));
        self::assertFileDoesNotExist($path);

        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturnCallback(static function () use ($db): ?Operator {
            $db->fetchOne('SELECT id FROM operators');

            return null;
        });
        $command = $this->command($mail, $site, initial: $initial, connection: $db);
        self::assertSame(0, $command->execute($options));
        self::assertSame(1, $command->execute([]));
        $db->executeStatement('CREATE TABLE operators (wrong_column INTEGER)');
        self::assertSame(1, $command->execute($options));
        self::assertStringContainsString('cannot read operator', $command->getDisplay());
    }

    public function testManualProductionSeedRejectsReservedInitialRecipients(): void
    {
        $rules = OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml');
        $this->expectException(\InvalidArgumentException::class);
        $this->expectExceptionMessageMatches('/^Reserved mail domain in MAIL_INITIAL_SYSTEM_RECIPIENT$/');
        $this->seed($rules, 'prod', new InitialMailRecipients('contact@company.org', 'private@example.net'));
    }

    public function testFullCheckRequiresContactAndSecurityDestinationsEvenWithSeedInputs(): void
    {
        $rules = OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml');
        $initial = new InitialMailRecipients('contact@company.org', 'security@company.test');
        $operator = $this->seed($rules, 'prod', $initial);
        self::assertSame(['contact@company.org'], $operator->contactRecipients);
        self::assertSame(['security@company.test'], $operator->systemRecipients);
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($operator);
        $command = $this->command(new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600), $site, initial: $initial);
        self::assertSame(0, $command->execute(['--environment-only' => true, '--first-install' => true]));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('systemRecipients uses a .test domain', $command->getDisplay());
        self::assertStringContainsString('moderationRecipients missing', $command->getDisplay());

        foreach (['systemRecipients', 'contactRecipients'] as $field) {
            $operator->changeRouting($rules->forInitialMailSetup(), new OperatorRouting(
                'contactRecipients' === $field ? [] : ['contact@company.org'],
                'systemRecipients' === $field ? [] : ['security@company.org'],
                '',
                '',
                '',
                ['moderator@company.org'],
            ));
            self::assertSame(1, $command->execute([]));
            self::assertStringContainsString($field . ' missing', $command->getDisplay());
            self::assertStringNotContainsString('configuration OK', $command->getDisplay());
            self::assertStringNotContainsString('@', $command->getDisplay());
        }
    }

    public function testAllSixDemoFieldsAreReportedOnAnExistingProduction(): void
    {
        $site = self::createStub(SiteRepository::class);
        $site->method('operator')->willReturn($this->seed(OperatorRules::fromFile(__DIR__ . '/../../../config/operator-rules.yaml'), 'staging'));
        $command = $this->command(new MailConfiguration('smtp://mailer:1025', 'sender@company.org', '', '', 600), $site);
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('contactRecipients, systemRecipients, moderationRecipients, fromAddress, bounceAddress, publicReplyAddress', $command->getDisplay());
        self::assertStringNotContainsString('@', $command->getDisplay());
    }

    private function seed(OperatorRules $rules, string $mode, InitialMailRecipients $initial = new InitialMailRecipients()): Operator
    {
        $operator = null;
        $entities = self::createStub(EntityManagerInterface::class);
        $entities->method('find')->willReturn(null);
        $entities->method('persist')->willReturnCallback(static function (Operator $seed) use (&$operator): void {
            $operator = $seed;
        });
        new OperatorSeeder($entities, $rules, 'prod', $mode, $initial)->seed();
        self::assertInstanceOf(Operator::class, $operator);

        return $operator;
    }

    private function command(MailConfiguration $mail, SiteRepository $site, string $mode = 'prod', InitialMailRecipients $initial = new InitialMailRecipients(), ?Connection $connection = null): CommandTester
    {
        $connection ??= DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        return new CommandTester(new MailCheckCommand(
            static fn (): MailConfiguration => $mail,
            new CheckOperatorMail($site, $connection),
            $mode,
            base64_encode(str_repeat('x', 32)),
            initial: $initial,
        ));
    }
}
