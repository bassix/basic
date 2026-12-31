<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use App\Core\Identity\Application\EnsureStaffAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Presentation\Console\EnsureStaffCommand;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\BufferedOutput;

/** `app:staff:ensure` (#941): one JSON line, a working account is kept, a missing one is created, reserved addresses only. */
#[Group('critical')]
final class EnsureStaffCommandTest extends KernelTestCase
{
    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    public function testCreatesAnActiveAccountWithItsProfilesAndReturnsThePasswordInTheJsonLineOnly(): void
    {
        [$code, $result, $raw] = $this->ensure('qa-editorial-dev@example.invalid', ['ROLE_EDITORIAL']);

        self::assertSame(Command::SUCCESS, $code);
        self::assertSame('created', $result['status']);
        $row = $this->connection()->fetchAssociative('SELECT * FROM app_user WHERE email = ?', ['qa-editorial-dev@example.invalid']);
        self::assertIsArray($row);
        self::assertSame('active', $row['status']);
        self::assertSame(['ROLE_EDITORIAL'], json_decode((string) $row['profiles'], true, flags: \JSON_THROW_ON_ERROR));
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify((string) $row['password_hash'], PlainPassword::fromString($result['password'])));
        self::assertSame(1, substr_count($raw, $result['password']));
    }

    public function testAWorkingAccountIsKeptAndItsPasswordIsNotChanged(): void
    {
        [, $created] = $this->ensure('qa-contact-dev@example.invalid', ['ROLE_CONTACT']);
        $before = $this->connection()->fetchAssociative('SELECT password_hash, security_version FROM app_user WHERE email = ?', ['qa-contact-dev@example.invalid']);

        [$code, $result] = $this->ensure('qa-contact-dev@example.invalid', ['ROLE_CONTACT'], $created['password']);

        self::assertSame(Command::SUCCESS, $code);
        self::assertSame(['status' => 'ok'], $result);
        self::assertSame($before, $this->connection()->fetchAssociative('SELECT password_hash, security_version FROM app_user WHERE email = ?', ['qa-contact-dev@example.invalid']));
    }

    public function testAnAccountThatDoesNotMatchIsRefusedUnlessRepairIsGiven(): void
    {
        $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN']);

        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], 'a-password-that-does-not-work');
        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);

        [$code, $repaired, $raw] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN', 'ROLE_EDITORIAL'], 'a-password-that-does-not-work', true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertSame('repaired', $repaired['status']);
        self::assertStringNotContainsString('a-password-that-does-not-work', $raw);
        $row = $this->connection()->fetchAssociative('SELECT profiles, security_version FROM app_user WHERE email = ?', ['qa-admin-dev@example.invalid']);
        self::assertIsArray($row);
        self::assertEqualsCanonicalizing(['ROLE_ADMIN', 'ROLE_EDITORIAL'], json_decode((string) $row['profiles'], true, flags: \JSON_THROW_ON_ERROR));
        [, $kept] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN', 'ROLE_EDITORIAL'], $repaired['password']);
        self::assertSame('ok', $kept['status']);
    }

    public function testRotateGivesTheSameUserANewPasswordAndTheOldOneStopsWorking(): void
    {
        [, $created] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN', 'ROLE_EDITORIAL']);
        $before = $this->connection()->fetchAssociative('SELECT id, profiles, status FROM app_user WHERE email = ?', ['qa-admin-dev@example.invalid']);
        self::assertIsArray($before);

        [$code, $rotated, $raw] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'test', false, false, true);

        self::assertSame(Command::SUCCESS, $code);
        self::assertSame('rotated', $rotated['status']);
        self::assertSame(1, substr_count($raw, $rotated['password']));
        $row = $this->connection()->fetchAssociative('SELECT id, profiles, status, password_hash FROM app_user WHERE email = ?', ['qa-admin-dev@example.invalid']);
        self::assertIsArray($row);
        self::assertSame($before['id'], $row['id']);
        self::assertSame($before['profiles'], $row['profiles'], 'roles stay as they were');
        self::assertSame($before['status'], $row['status']);
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
        $hasher = self::getContainer()->get(PasswordHasher::class);
        self::assertTrue($hasher->verify((string) $row['password_hash'], PlainPassword::fromString($rotated['password'])));
        self::assertFalse($hasher->verify((string) $row['password_hash'], PlainPassword::fromString($created['password'])));
        self::assertNotSame($created['password'], $rotated['password']);
    }

    public function testRotateRefusesAnInactiveAccountAndNeedsTheExplicitPasswordRequest(): void
    {
        $email = 'qa-contact-dev@example.invalid';
        $this->ensure($email, ['ROLE_CONTACT']);
        [$code, $result] = $this->ensure($email, ['ROLE_CONTACT'], null, false, false, 'test', false, false, true);
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('--show-password', $result['reason']);

        $this->connection()->executeStatement("UPDATE app_user SET prior_status = status, status = 'deactivated' WHERE email = ?", [$email]);
        $hash = $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', [$email]);
        [$code, $result] = $this->ensure($email, ['ROLE_CONTACT'], null, false, true, 'test', false, false, true);
        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);
        self::assertSame($hash, $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', [$email]));
    }

    public function testRotateNeverCreatesAMissingAccount(): void
    {
        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'test', false, false, true);

        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);
        self::assertStringContainsString('without --rotate', $result['reason']);
        self::assertArrayNotHasKey('password', $result);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testRotateWithAPasswordTheCallerStoredFirstSetsExactlyThatPasswordAndReturnsNone(): void
    {
        $email = 'qa-admin-dev@example.invalid';
        [, $created] = $this->ensure($email, ['ROLE_ADMIN']);
        $canary = 'canary-not-a-secret-0001';

        [$code, $result, $raw] = $this->ensure($email, ['ROLE_ADMIN'], null, false, false, 'test', false, false, true, $canary);

        self::assertSame(Command::SUCCESS, $code);
        self::assertSame(['status' => 'rotated'], $result);
        self::assertStringNotContainsString($canary, $raw);
        $hash = (string) $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', [$email]);
        $hasher = self::getContainer()->get(PasswordHasher::class);
        self::assertTrue($hasher->verify($hash, PlainPassword::fromString($canary)));
        self::assertFalse($hasher->verify($hash, PlainPassword::fromString($created['password'])));
    }

    public function testRotateWithAPasswordRefusesAShortOneAndAMissingAccountWithoutWriting(): void
    {
        $email = 'qa-admin-dev@example.invalid';
        [$code, $result] = $this->ensure($email, ['ROLE_ADMIN'], null, false, false, 'test', false, false, true, 'canary-not-a-secret-0002');
        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));

        $this->ensure($email, ['ROLE_ADMIN']);
        $before = $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', [$email]);
        [$code, $result] = $this->ensure($email, ['ROLE_ADMIN'], null, false, false, 'test', false, false, true, 'short');
        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);
        self::assertSame($before, $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', [$email]));
    }

    public function testTheReadOnlyCheckAnswersValidInvalidAndMissingAndNeverCreatesOrChangesAnAccount(): void
    {
        $email = 'qa-admin-dev@example.invalid';
        [$code, $result] = $this->ensure($email, ['ROLE_ADMIN'], null, false, false, 'test', false, false, false, null, 'canary-not-a-secret-0003');
        self::assertSame([Command::SUCCESS, 'missing'], [$code, $result['status']]);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'), 'a missing account is not created');

        [, $created] = $this->ensure($email, ['ROLE_ADMIN', 'ROLE_EDITORIAL']);
        $before = $this->connection()->fetchAssociative('SELECT * FROM app_user WHERE email = ?', [$email]);
        [, $valid, $raw] = $this->ensure($email, ['ROLE_CONTACT'], null, false, false, 'test', false, false, false, null, $created['password']);
        self::assertSame('valid', $valid['status'], 'independent of the profiles that are named');
        self::assertStringNotContainsString($created['password'], $raw);
        [, $invalid] = $this->ensure($email, ['ROLE_ADMIN'], null, false, false, 'test', false, false, false, null, 'canary-not-a-secret-0004');
        self::assertSame('invalid', $invalid['status']);
        self::assertSame($before, $this->connection()->fetchAssociative('SELECT * FROM app_user WHERE email = ?', [$email]), 'nothing changed');
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testRotateIsRefusedInProductionWithoutTheNonProductionConfirmation(): void
    {
        $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN']);
        $hash = $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', ['qa-admin-dev@example.invalid']);

        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod', false, false, true);

        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('production', $result['reason']);
        self::assertSame($hash, $this->connection()->fetchOne('SELECT password_hash FROM app_user WHERE email = ?', ['qa-admin-dev@example.invalid']));

        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod', true, false, true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertSame('rotated', $result['status']);
    }

    public function testRealLookingAddressesUnknownProfilesAndMissingProfilesAreRefusedWithoutWriting(): void
    {
        foreach ([['person@company.com', ['ROLE_ADMIN']], ['qa@example.invalid', ['ROLE_GOD']], ['qa@example.invalid', []]] as [$email, $profiles]) {
            [$code, $result] = $this->ensure($email, $profiles);
            self::assertSame(Command::FAILURE, $code, $email);
            self::assertSame('refused', $result['status']);
        }
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testRepairNeverReactivatesATrashedAccount(): void
    {
        $email = 'qa-trash-dev@example.invalid';
        $this->ensure($email, ['ROLE_CONTACT']);
        $this->connection()->executeStatement("UPDATE app_user SET prior_status = status, status = 'trash', security_version = security_version + 1 WHERE email = ?", [$email]);
        $before = $this->connection()->fetchAssociative('SELECT status, security_version FROM app_user WHERE email = ?', [$email]);
        [$code, $result] = $this->ensure($email, ['ROLE_ADMIN'], null, true);
        self::assertSame(Command::FAILURE, $code);
        self::assertSame('refused', $result['status']);
        self::assertStringContainsString('trash', $result['reason']);
        self::assertSame($before, $this->connection()->fetchAssociative('SELECT status, security_version FROM app_user WHERE email = ?', [$email]));
    }

    public function testProductionModeRefusesUnlessNonProductionIsConfirmedAndThePasswordNeedsAnExplicitRequest(): void
    {
        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod');
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('production', $result['reason']);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));

        [$code, $result] = $this->ensure('qa-admin-dev@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod', true);
        self::assertSame(Command::SUCCESS, $code, 'dev and stage hosts run production builds and assert their environment');
        self::assertSame('created', $result['status']);

        [$code, $result, $raw] = $this->ensure('qa-editorial-dev@example.invalid', ['ROLE_EDITORIAL'], null, false, false);
        self::assertSame(Command::FAILURE, $code);
        self::assertStringContainsString('--show-password', $result['reason']);
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'), 'nothing was created without the explicit request');
        self::assertStringNotContainsString('"password"', $raw);
    }

    public function testProductionNeedsTheExplicitForceFlagOfTheFreshDemoLoad(): void
    {
        [$code] = $this->ensure('qa-admin-production@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod');
        self::assertSame(Command::FAILURE, $code, 'a normal production run stays refused');
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM app_user'));

        [$code, $result] = $this->ensure('qa-admin-production@example.invalid', ['ROLE_ADMIN'], null, false, true, 'prod', false, true);
        self::assertSame(Command::SUCCESS, $code);
        self::assertSame('created', $result['status']);
    }

    /** @param list<string> $profiles
     * @return array{0: int, 1: array<string, string>, 2: string} */
    private function ensure(string $email, array $profiles, ?string $stdin = null, bool $repair = false, bool $show = true, string $environment = 'test', bool $confirm = false, bool $forceProduction = false, bool $rotate = false, ?string $newPassword = null, ?string $check = null): array
    {
        $stream = fopen('php://memory', 'w+');
        self::assertIsResource($stream);
        fwrite($stream, (string) ($stdin ?? $newPassword ?? $check));
        rewind($stream);
        $command = new EnsureStaffCommand(self::getContainer()->get(EnsureStaffAccount::class), $environment, $stream);
        $output = new BufferedOutput();
        $code = $command($output, $email, $profiles, null !== $stdin, $repair, $show, $confirm, $forceProduction, $rotate, null !== $newPassword, null !== $check);
        $raw = $output->fetch();

        return [$code, json_decode(trim($raw), true, flags: \JSON_THROW_ON_ERROR), $raw];
    }

    private function connection(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
