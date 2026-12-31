<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Infrastructure\Logging\RedactSensitiveDataProcessor;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Uid\UuidV7;

/**
 * `app:admin:create` (R-32-12): one active admin, the password printed once and never logged, a repeat changes nothing;
 * with `--invite` a `pending` admin and its invitation mail instead of a password.
 */
#[Group('critical')]
final class CreateAdminCommandTest extends KernelTestCase
{
    public function testCreatesOneActiveAdminAndPrintsTheGeneratedPasswordOnce(): void
    {
        $command = $this->command();

        self::assertSame(0, $command->execute(['email' => 'Admin@Example.org']));

        $rows = $this->connection()->fetchAllAssociative('SELECT * FROM app_user');
        self::assertCount(1, $rows);
        $row = $rows[0];
        self::assertSame('admin@example.org', $row['email']);
        self::assertSame('active', $row['status']);
        self::assertSame(['ROLE_ADMIN'], json_decode((string) $row['profiles'], true, flags: \JSON_THROW_ON_ERROR));
        self::assertSame(1, (int) $row['security_version']);
        self::assertSame('en', $row['locale']);
        self::assertNull($row['display_name']);
        self::assertInstanceOf(UuidV7::class, Uuid::fromString((string) $row['id']));

        $password = $this->printedPassword($command->getDisplay());
        self::assertGreaterThanOrEqual(8, mb_strlen($password));
        self::assertLessThanOrEqual(128, mb_strlen($password));
        self::assertSame(1, substr_count($command->getDisplay(), $password), 'The password is printed exactly once.');
        self::assertStringStartsWith('$argon2id$', (string) $row['password_hash']);
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify((string) $row['password_hash'], PlainPassword::fromString($password)));
    }

    public function testASecondRunWithTheSameNormalizedAddressFailsAndChangesNothing(): void
    {
        $command = $this->command();
        self::assertSame(0, $command->execute(['email' => 'admin@example.org']));
        $before = TableSnapshot::table($this->connection(), 'app_user');

        self::assertSame(1, $command->execute(['email' => " ADMIN@example.org\n"]));

        self::assertStringContainsString('already exists', $command->getDisplay());
        self::assertSame($before, TableSnapshot::table($this->connection(), 'app_user'));
    }

    public function testAMalformedAddressFailsWithoutCreatingAnAccount(): void
    {
        $command = $this->command();

        self::assertSame(1, $command->execute(['email' => 'not-an-address']));

        self::assertStringContainsString('not valid', $command->getDisplay());
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testTheRunLogsNeitherThePasswordNorItsHash(): void
    {
        $command = $this->command();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();

        self::assertSame(0, $command->execute(['email' => 'admin@example.org']));
        $password = $this->printedPassword($command->getDisplay());
        $hash = (string) $this->connection()->fetchOne('SELECT password_hash FROM app_user');
        // Positive control: the redaction processor is registered and covers the key `password`.
        self::getContainer()->get('logger')->info('control', ['password' => $password]);

        $records = $handler->getRecords();
        $log = implode("\n", array_map(static fn (LogRecord $record): string => $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR), $records));
        self::assertNotEmpty($records);
        self::assertSame(RedactSensitiveDataProcessor::REDACTED, end($records)->context['password'] ?? null);
        self::assertStringNotContainsString($password, $log);
        self::assertStringNotContainsString($hash, $log);
    }

    public function testWithInviteCreatesAPendingAdminWithOneInvitationMailAndPrintsNoPassword(): void
    {
        $command = $this->command();
        // The mail carries the site's branding: the seed has run before, as on every installation.
        self::getContainer()->get(SettingsSeeder::class)->seed();

        self::assertSame(0, $command->execute(['email' => 'A@X.org', '--invite' => true]));

        $row = $this->connection()->fetchAssociative('SELECT * FROM app_user');
        self::assertIsArray($row);
        self::assertSame(['a@x.org', 'pending', null, ['ROLE_ADMIN']], [$row['email'], $row['status'], $row['password_hash'], json_decode((string) $row['profiles'], true, flags: \JSON_THROW_ON_ERROR)]);
        $invitation = $this->connection()->fetchAssociative('SELECT * FROM invitation');
        self::assertIsArray($invitation);
        self::assertSame([$row['id'], null], [$invitation['user_id'], $invitation['created_by']]);
        self::assertSame([['invitation', $invitation['id']]], array_map(array_values(...), $this->connection()->fetchAllAssociative('SELECT occasion, record_id FROM mail_intent')));
        self::assertStringContainsString('pending', $command->getDisplay());
        self::assertStringNotContainsString('Password', $command->getDisplay());
        self::assertStringNotContainsString('token=', $command->getDisplay());

        self::assertSame(1, $command->execute(['email' => 'a@x.org', '--invite' => true]));
        self::assertStringContainsString('already exists', $command->getDisplay());

        foreach (['not-an-address', 'person@.example.org'] as $address) {
            self::assertSame(1, $command->execute(['email' => $address, '--invite' => true]));
            self::assertStringContainsString('not valid', $command->getDisplay());
        }
        $this->connection()->executeStatement('UPDATE settings SET budget_queue_max = 1');
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertSame(1, $command->execute(['email' => 'b@x.org', '--invite' => true]));
        self::assertStringContainsString('mail queue is full', $command->getDisplay());
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testSeedingCreatesNoAccount(): void
    {
        self::assertSame(0, new CommandTester(new Application(self::bootKernel())->find('app:seed'))->execute([]));

        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    private function command(): CommandTester
    {
        return new CommandTester(new Application(self::bootKernel())->find('app:admin:create'));
    }

    private function connection(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }

    private function printedPassword(string $display): string
    {
        $lines = array_values(array_filter(array_map(trim(...), explode("\n", $display)), static fn (string $line): bool => '' !== $line));
        self::assertCount(2, $lines, 'One notice line and one password line.');

        return $lines[1];
    }
}
