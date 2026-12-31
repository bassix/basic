<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SmtpConnectionVerifier;
use App\Core\Mail\Application\VerifyMailAccountImap;
use App\Core\Mail\Application\VerifyMailAccountSmtp;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Infrastructure\Crypto\SodiumMailCredentialVault;
use App\Core\Mail\Presentation\Console\SinkMailAccountCommand;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;
use Psr\Log\LoggerInterface;
use Psr\Log\NullLogger;
use Symfony\Component\Console\Tester\CommandTester;

#[Group('critical')]
final class SeedSinkMailAccountTest extends TestCase
{
    private const array FIXTURE = ['MAIL_TEST_SMTP_HOST' => 'mailer', 'MAIL_TEST_SMTP_PORT' => '1025', 'MAIL_TEST_SMTP_ENCRYPTION' => 'none', 'MAIL_TEST_SMTP_USERS' => 'owner@example.invalid,writer@example.invalid,desk@example.invalid'];
    private const array PERSONA_FIXTURE = [...self::FIXTURE, 'MAIL_TEST_IMAP_HOST' => 'mailer', 'MAIL_TEST_IMAP_PORT' => '1143', 'MAIL_TEST_IMAP_ENCRYPTION' => 'none', 'MAIL_TEST_IMAP_USERS' => self::FIXTURE['MAIL_TEST_SMTP_USERS']];
    private const string PERSONA_DSN = 'smtp://owner%%40example.invalid:%s@mailer:1025';
    private const array ANONYMOUS_SMTP = ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => '', 'password' => null];
    private const array NO_IMAP = ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null];

    #[TestWith(['dev', 'smtp', '?auto_tls=false', 'none'])]
    #[TestWith(['minimal', 'smtp', '', 'none'])]
    #[TestWith(['staging', 'smtp', '?require_tls=true', 'starttls'])]
    #[TestWith(['e2e', 'smtps', '', 'tls'])]
    public function testBoundedAdminSeedSealsOnceRetriesSmtpAndLeavesImapAndCopyOff(string $mode, string $scheme, string $query, string $encryption): void
    {
        $account = null;
        $accounts = self::createMock(MailAccounts::class);
        $accounts->method('current')->willReturnCallback(static function () use (&$account): ?MailAccount { return $account; });
        $accounts->expects(self::exactly(2))->method('save')->willReturnCallback(static function (MailAccount $saved) use (&$account): void { $account = $saved; });
        $vault = new SodiumMailCredentialVault(null, 'synthetic-seed-test', 'test');
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::exactly(2))->method('verify')->with('mailer', 1025, $encryption, 'owner@example.invalid', 'synthetic:password')->willReturnOnConsecutiveCalls(
            ['stages' => [], 'errorCode' => 'connection_failed'],
            ['stages' => [], 'errorCode' => null],
        );
        $dsn = $scheme . '://owner%40example.invalid:synthetic%3Apassword@mailer:1025' . $query;
        $fixture = [...self::FIXTURE, 'MAIL_TEST_SMTP_ENCRYPTION' => $encryption];
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode, ...$fixture]);
        $seed = new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, new FixedClock('2031-03-01'), $vault, $dsn, fixture: $fixture);
        $seed->seed();
        self::assertInstanceOf(MailAccount::class, $account);
        self::assertFalse($account->smtpReady());
        $cipher = $account->smtpConfiguration()['password'];
        self::assertNotNull($cipher);
        self::assertStringStartsWith('v1:', $cipher);
        self::assertSame('synthetic:password', $vault->open($cipher));
        self::assertStringNotContainsString('synthetic:password', json_encode([$account->view(), $account->journal(), $cipher], JSON_THROW_ON_ERROR));
        $seed->seed();
        $seed->seed();
        self::assertSame($cipher, $account->smtpConfiguration()['password']);
        self::assertTrue($account->smtpReady());
        self::assertFalse($account->imapVerified());
        self::assertSame('none', $account->copyMode());
        self::assertSame('', $account->sentFolder());
        self::assertNull($account->imapConfiguration()['password']);
    }

    /** @return iterable<string,array{string,string,array<string,mixed>}> */
    public static function rejectedPersonaSeeds(): iterable
    {
        $dsn = 'smtp://owner%40example.invalid:synthetic@mailer:1025';

        yield 'no bounds' => ['dev', $dsn, []];

        yield 'production even with bounds' => ['prod', $dsn, self::FIXTURE];

        yield 'partial bounds' => ['dev', $dsn, ['MAIL_TEST_SMTP_USERS' => self::FIXTURE['MAIL_TEST_SMTP_USERS']]];

        yield 'editorial is not installation account' => ['dev', str_replace('owner%40', 'writer%40', $dsn), self::FIXTURE];

        yield 'foreign host' => ['staging', str_replace('@mailer:', '@relay.example.org:', $dsn), self::FIXTURE];

        yield 'foreign port' => ['dev', str_replace(':1025', ':2525', $dsn), self::FIXTURE];

        yield 'foreign encryption' => ['dev', $dsn . '?require_tls=true', self::FIXTURE];

        yield 'malformed identities' => ['dev', $dsn, [...self::FIXTURE, 'MAIL_TEST_SMTP_USERS' => 'owner@example.invalid,owner@example.invalid,desk@example.invalid']];

        yield 'anonymous does not bypass bounds' => ['dev', 'smtp://mailer:1025', self::FIXTURE];

        yield 'control in password' => ['dev', str_replace(':synthetic@', ':synthetic%00@', $dsn), self::FIXTURE];
    }

    /** @param array<string,mixed> $fixture */
    #[DataProvider('rejectedPersonaSeeds')]
    public function testPersonaRejectionPrecedesVaultAndPersistence(string $mode, string $dsn, array $fixture): void
    {
        $accounts = self::createMock(MailAccounts::class);
        $accounts->expects(self::never())->method('current');
        $accounts->expects(self::never())->method('save');
        $vault = self::createMock(MailCredentialVault::class);
        $vault->expects(self::never())->method('seal');
        $vault->expects(self::never())->method('open');
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::never())->method('verify');
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode, 'MAIL_LIVE_TEST' => '1', 'MAIL_LIVE_ALLOWLIST' => 'owner@example.invalid', 'MAIL_SINK_DSN' => $dsn, ...$fixture]);
        new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, new FixedClock('2031-03-01'), $vault, $dsn, fixture: $fixture)->seed();
    }

    public function testUntouchedAnonymousSinkAccountBecomesTheAdminMailboxVerifiedByTheProduct(): void
    {
        $account = MailAccount::create('Development mail sink', '', self::ANONYMOUS_SMTP, self::NO_IMAP, new \DateTimeImmutable(), 'system:sink-seed');
        $account->markSmtpVerified($account->smtpFingerprint());
        [$seed, $accounts, $vault, $saves] = $this->personaSeeder($account, 'synthetic-admin-mailbox');
        $result = $seed->provision();
        self::assertSame(['account' => SeedSinkMailAccount::REPLACED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $result);
        self::assertSame(['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => 'owner@example.invalid'], array_diff_key($account->smtpConfiguration(), ['password' => true]));
        self::assertSame(['host' => 'mailer', 'port' => 1143, 'encryption' => 'none', 'username' => 'owner@example.invalid'], array_diff_key($account->imapConfiguration(), ['password' => true]));
        self::assertSame('synthetic-admin-mailbox', $vault->open((string) $account->smtpConfiguration()['password']));
        self::assertSame('synthetic-admin-mailbox', $vault->open((string) $account->imapConfiguration()['password']));
        self::assertSame(['none', 'Sent', 'Development mail sink'], [$account->copyMode(), $account->sentFolder(), $account->view()['label']]);
        self::assertSame([], array_diff(array_unique(array_column($account->journal(), 'actor')), ['system:sink-seed', 'system:imap-verification']));
        self::assertStringNotContainsString('synthetic-admin-mailbox', json_encode([$account->view(), $account->journal()], JSON_THROW_ON_ERROR));
        // Repeatable: a second run (also the next deploy's app:seed) changes, saves and verifies nothing.
        $before = [$account->view(), $account->ciphertexts(), $account->journal(), $saves['count']];
        self::assertSame(SeedSinkMailAccount::UNCHANGED, $seed->provision()['account']);
        self::assertSame($before, [$account->view(), $account->ciphertexts(), $account->journal(), $saves['count']]);
    }

    public function testFreshPersonaSetupEndsInTheSameStateAsTheReplacement(): void
    {
        [$seed, $accounts] = $this->personaSeeder(null, 'synthetic-admin-mailbox');
        self::assertSame(['account' => SeedSinkMailAccount::CREATED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $seed->provision());
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        self::assertSame(['owner@example.invalid', 'owner@example.invalid', 'none', 'Sent'], [$account->smtpConfiguration()['username'], $account->imapConfiguration()['username'], $account->copyMode(), $account->sentFolder()]);
        self::assertSame(SeedSinkMailAccount::UNCHANGED, $seed->provision()['account']);
    }

    public function testAHealedMailboxPasswordIsSealedAgainAndVerifiedAgain(): void
    {
        [$seed, $accounts] = $this->personaSeeder(null, 'synthetic-old-mailbox');
        $seed->provision();
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        [$healed, , $vault] = $this->personaSeeder($account, 'synthetic-new-mailbox');
        self::assertSame(['account' => SeedSinkMailAccount::UPDATED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $healed->provision());
        self::assertSame('synthetic-new-mailbox', $vault->open((string) $account->smtpConfiguration()['password']));
        self::assertSame('synthetic-new-mailbox', $vault->open((string) $account->imapConfiguration()['password']));
    }

    public function testARenamedPersonaLoginFollowsTheEnvironmentAndTheUndoReturnsToTheAnonymousSink(): void
    {
        // A CD host can start with other role addresses than the registry ensures: the journal, not the login, proves the
        // account is the seeder's own, so it follows the environment instead of being reported as an operator's.
        [$seed, $accounts] = $this->personaSeeder(null, 'synthetic-first-mailbox');
        $seed->provision();
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        [$renamed] = $this->personaSeeder($account, 'synthetic-first-mailbox', admin: 'chief@example.invalid');
        self::assertSame(['account' => SeedSinkMailAccount::UPDATED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $renamed->provision());
        self::assertSame(['chief@example.invalid', 'chief@example.invalid'], [$account->smtpConfiguration()['username'], $account->imapConfiguration()['username']]);
        // Undo (MAIL_PERSONAS=0): the anonymous sink account again, without opening the stored password.
        $store = new \ArrayObject(['account' => $account]);
        $anonymous = self::createStub(MailAccounts::class);
        $anonymous->method('current')->willReturnCallback(static fn (): ?MailAccount => $store['account']);
        $anonymous->method('save')->willReturnCallback(static function (MailAccount $saved) use ($store): void { $store['account'] = $saved; });
        $verifier = self::createStub(SmtpConnectionVerifier::class);
        $verifier->method('verify')->willReturn(['stages' => [], 'errorCode' => null]);
        $undo = $this->seeder($anonymous, $verifier, 'dev', 'smtp://mailer:1025')->provision();
        self::assertSame(['account' => SeedSinkMailAccount::UPDATED, 'smtp' => true, 'imap' => null, 'stale' => false, 'login' => false], $undo);
        self::assertSame(['', false, '', false], [$account->smtpConfiguration()['username'], $account->view()['smtp']['hasPassword'], $account->imapConfiguration()['host'], $account->view()['imap']['hasPassword']]);
    }

    /** @return iterable<string,array{\Closure(MailAccount):void}> */
    public static function operatorEdits(): iterable
    {
        $smtp = self::ANONYMOUS_SMTP;
        $imap = self::NO_IMAP;
        $policy = static fn (string $reply, string $copy, string $folder, bool $paused, array $signature): \Closure => static function (MailAccount $a) use ($reply, $copy, $folder, $paused, $signature): void {
            /* @var array<string,string> $signature */
            $a->updatePolicy($a->version(), $reply, $copy, $folder, $paused, $signature, new \DateTimeImmutable(), 'user:0190-operator');
        };

        yield 'account label' => [static fn (MailAccount $a) => self::edit($a, 'Main mailbox', '', $smtp, $imap)];

        yield 'sender name' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', 'Basic Demo', $smtp, $imap)];

        yield 'SMTP username' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', '', [...$smtp, 'username' => 'owner@example.invalid'], $imap)];

        yield 'SMTP password' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', '', [...$smtp, 'password' => 'cipher-from-the-form'], $imap)];

        yield 'SMTP port' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', '', [...$smtp, 'port' => 2525], $imap)];

        yield 'IMAP host' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', '', $smtp, [...$imap, 'host' => 'mailer'])];

        yield 'IMAP username' => [static fn (MailAccount $a) => self::edit($a, 'Development mail sink', '', $smtp, [...$imap, 'username' => 'owner@example.invalid'])];

        yield 'reply mode' => [$policy('closed', 'none', '', false, [])];

        yield 'copy mode' => [$policy('allowed', 'provider', '', false, [])];

        yield 'sent folder' => [$policy('allowed', 'none', 'Sent', false, [])];

        yield 'paused' => [$policy('allowed', 'none', '', true, [])];

        yield 'signature' => [$policy('allowed', 'none', '', false, ['en' => 'Regards'])];

        yield 'edited and changed back' => [static function (MailAccount $a) use ($smtp, $imap): void {
            self::edit($a, 'Main mailbox', '', $smtp, $imap);
            self::edit($a, 'Development mail sink', '', $smtp, $imap);
        }];
    }

    /** @param \Closure(MailAccount):void $edit */
    #[DataProvider('operatorEdits')]
    public function testEveryOperatorEditKeepsTheAccountWithoutOpeningItsCredentials(\Closure $edit): void
    {
        $account = MailAccount::create('Development mail sink', '', self::ANONYMOUS_SMTP, self::NO_IMAP, new \DateTimeImmutable(), 'system:sink-seed');
        $account->markSmtpVerified($account->smtpFingerprint());
        $edit($account);
        $accounts = self::createMock(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $accounts->expects(self::never())->method('save');
        $vault = self::createMock(MailCredentialVault::class);
        $vault->expects(self::never())->method('open');
        $vault->expects(self::never())->method('seal');
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::never())->method('verify');
        $mailbox = self::createMock(SentMailbox::class);
        $mailbox->expects(self::never())->method('verify');
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev', ...self::PERSONA_FIXTURE]);
        $seed = new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, new FixedClock('2031-03-01'), $vault, \sprintf(self::PERSONA_DSN, 'synthetic'), fixture: self::PERSONA_FIXTURE, imapVerification: new VerifyMailAccountImap($accounts, $mailbox, $route, new FixedClock('2031-03-01')));
        $before = [$account->view(), $account->ciphertexts(), $account->journal()];
        $result = $seed->provision();
        self::assertSame([SeedSinkMailAccount::KEPT, true], [$result['account'], $result['operator'] ?? null]);
        self::assertSame($before, [$account->view(), $account->ciphertexts(), $account->journal()]);
    }

    public function testAKeptAnonymousAccountReportsItsStaleVerificationAndTheCommandPrintsNoCredential(): void
    {
        $account = MailAccount::create('Development mail sink', '', self::ANONYMOUS_SMTP, self::NO_IMAP, new \DateTimeImmutable(), 'system:sink-seed');
        $account->update(1, 'Development mail sink', 'Basic Demo', self::ANONYMOUS_SMTP, self::NO_IMAP, new \DateTimeImmutable(), 'user:0190-operator');
        $account->markSmtpVerified($account->smtpFingerprint());
        [$seed] = $this->personaSeeder($account, 'synthetic-admin-mailbox', expectSaves: false);
        self::assertSame(['account' => SeedSinkMailAccount::KEPT, 'smtp' => true, 'imap' => false, 'stale' => true, 'login' => false, 'adminLogin' => false, 'operator' => true], $seed->provision());
        $command = new CommandTester(new SinkMailAccountCommand($seed));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('Mail account kept as it is: an operator created or changed it.', $command->getDisplay());
        self::assertStringContainsString('predates this sink', $command->getDisplay());

        [$fresh] = $this->personaSeeder(null, 'synthetic-admin-mailbox');
        $command = new CommandTester(new SinkMailAccountCommand($fresh));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('Mail account set to the Admin persona login (SMTP verified, IMAP verified)', $command->getDisplay());
        self::assertStringNotContainsString('synthetic-admin-mailbox', $command->getDisplay());
        self::assertStringNotContainsString('owner@example.invalid', $command->getDisplay());
    }

    public function testTheOperatorsSentCopyChoiceMakesThePersonaAccountTheirsAndAHealOnlyAsksToReenterThePassword(): void
    {
        [$seed, $accounts] = $this->personaSeeder(null, 'synthetic-old-mailbox');
        $seed->provision();
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        $account->updatePolicy($account->version(), 'allowed', 'imap', 'Sent', false, [], new \DateTimeImmutable(), 'user:0190-operator');
        $before = [$account->view(), $account->ciphertexts(), $account->journal()];
        [$healed] = $this->personaSeeder($account, 'synthetic-new-mailbox', expectSaves: false);
        $result = $healed->provision();
        self::assertSame([SeedSinkMailAccount::KEPT, true], [$result['account'], $result['adminLogin'] ?? null]);
        self::assertSame($before, [$account->view(), $account->ciphertexts(), $account->journal()]);
        $command = new CommandTester(new SinkMailAccountCommand($healed));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('after a renewed mailbox password, enter it again under Settings, Mail account', $command->getDisplay());
        self::assertStringNotContainsString('synthetic-', $command->getDisplay());
    }

    public function testAnAccountWithStarterValuesButNoJournalIsKeptAsNotTheStarterAccount(): void
    {
        // A database restored or migrated without journal entries: nothing proves the seeder wrote it.
        $account = MailAccount::create('Development mail sink', '', self::ANONYMOUS_SMTP, self::NO_IMAP, new \DateTimeImmutable(), 'system:sink-seed');
        $account->markSmtpVerified($account->smtpFingerprint());
        new \ReflectionProperty(MailAccount::class, 'journal')->setValue($account, []);
        $before = [$account->view(), $account->ciphertexts()];
        [$seed] = $this->personaSeeder($account, 'synthetic-admin-mailbox', expectSaves: false);
        $result = $seed->provision();
        self::assertSame([SeedSinkMailAccount::KEPT, false], [$result['account'], $result['operator'] ?? null]);
        self::assertSame($before, [$account->view(), $account->ciphertexts()]);
        $command = new CommandTester(new SinkMailAccountCommand($seed));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('Mail account kept as it is: it does not match the starter account of this environment.', $command->getDisplay());
    }

    public function testAnImapOutageLeavesImapUnverifiedFailsTheStepAndIsRetriedWithoutFurtherWrites(): void
    {
        $calls = new \ArrayObject(['count' => 0]);
        [$seed, $accounts, , $saves] = $this->personaSeeder(null, 'synthetic-admin-mailbox', imapCalls: $calls);
        self::assertSame(['account' => SeedSinkMailAccount::CREATED, 'smtp' => true, 'imap' => false, 'stale' => false, 'login' => true], $seed->provision());
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        $before = [$account->view(), $account->ciphertexts(), $account->journal(), $saves['count']];
        $command = new CommandTester(new SinkMailAccountCommand($seed));
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('IMAP not verified', $command->getDisplay());
        self::assertSame(2, $calls['count'], 'the next run retries IMAP');
        self::assertSame($before, [$account->view(), $account->ciphertexts(), $account->journal(), $saves['count']]);
    }

    public function testAPasswordSealedUnderAnotherKeyIsSealedAgainInsteadOfFailingEveryRun(): void
    {
        [$seed, $accounts, $oldVault] = $this->personaSeeder(null, 'synthetic-admin-mailbox');
        $seed->provision();
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        [$rekeyed, , $vault] = $this->personaSeeder($account, 'synthetic-admin-mailbox', appSecret: 'synthetic-other-key');
        self::assertSame(['account' => SeedSinkMailAccount::UPDATED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $rekeyed->provision());
        self::assertSame('synthetic-admin-mailbox', $vault->open((string) $account->smtpConfiguration()['password']));
        self::assertSame('synthetic-admin-mailbox', $vault->open((string) $account->imapConfiguration()['password']));
        $this->expectException(\InvalidArgumentException::class);
        $oldVault->open((string) $account->smtpConfiguration()['password']);
    }

    public function testOnlyTheMissingImapLoginIsWrittenSoAVerifiedSmtpLoginStaysVerified(): void
    {
        // The account an earlier release seeded: the Admin SMTP login verified, IMAP still empty. The sink is down for
        // SMTP right now; adding IMAP must neither re-seal the SMTP password nor need a new SMTP verification.
        $sealer = new SodiumMailCredentialVault(null, 'synthetic-seed-test', 'test');
        $smtp = ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => 'owner@example.invalid', 'password' => $sealer->seal('synthetic-admin-mailbox')];
        $account = MailAccount::create('Development mail sink', '', $smtp, self::NO_IMAP, new \DateTimeImmutable(), 'system:sink-seed');
        $account->markSmtpVerified($account->smtpFingerprint());
        [$seed] = $this->personaSeeder($account, 'synthetic-admin-mailbox', smtpError: 'connection_failed');
        self::assertSame(['account' => SeedSinkMailAccount::UPDATED, 'smtp' => true, 'imap' => true, 'stale' => false, 'login' => true], $seed->provision());
        self::assertSame($smtp['password'], $account->ciphertexts()['smtp']);
        self::assertSame(['imap.host', 'imap.port', 'imap.encryption', 'imap.username', 'imap.password'], array_column(array_slice($account->journal(), -6, 5), 'field'));
    }

    public function testAnUnverifiableSinkLoginFailsTheStepVisibly(): void
    {
        [$seed] = $this->personaSeeder(null, 'synthetic-admin-mailbox', smtpError: 'auth_failed');
        $command = new CommandTester(new SinkMailAccountCommand($seed));
        self::assertSame(1, $command->execute([]));
        self::assertStringContainsString('SMTP not verified', $command->getDisplay());
    }

    /** @return iterable<string, array{string,string,string,bool}> */
    public static function environments(): iterable
    {
        yield 'dev sink' => ['dev', 'smtp://mailer:1025', '', true];

        yield 'stage sink' => ['staging', 'smtp://mailer:1025', '', true];

        yield 'native sink' => ['dev', 'smtp://127.0.0.1:10251', '', true];

        yield 'E2E sink' => ['e2e', 'smtp://smtp4dev:25', '', true];

        yield 'native E2E service' => ['dev', 'smtp://172.22.0.4:1025', '172.22.0.4', true];

        yield 'production' => ['prod', 'smtp://mailer:1025', '', false];

        yield 'minimal is not opted in' => ['minimal', 'smtp://mailer:1025', '', false];

        yield 'real relay pinned as sink' => ['dev', 'smtp://smtp.example.com:587', '', false];

        yield 'stage relay pinned as sink' => ['staging', 'smtp://smtp.example.com:587', '', false];

        yield 'native override cannot authorize public IP' => ['dev', 'smtp://203.0.113.8:25', '203.0.113.8', false];

        yield 'private endpoint not designated as native sink' => ['dev', 'smtp://172.22.0.4:1025', '', false];

        yield 'credentialed endpoint' => ['dev', 'smtp://user:synthetic@mailer:1025', '', false];

        yield 'TLS relay' => ['dev', 'smtps://mailer:465', '', false];

        yield 'TLS option' => ['dev', 'smtp://mailer:1025?require_tls=true', '', false];

        yield 'host suffix' => ['dev', 'smtp://mailer.example.com:1025', '', false];

        yield 'invalid port' => ['dev', 'smtp://mailer:99999', '', false];

        yield 'no endpoint' => ['dev', '', '', false];
    }

    #[DataProvider('environments')]
    public function testOnlySafeNonproductionEndpointsAreCreatedAndVerified(string $mode, string $dsn, string $nativeHost, bool $allowed): void
    {
        $account = null;
        $accounts = self::createMock(MailAccounts::class);
        $accounts->method('current')->willReturnCallback(static function () use (&$account): ?MailAccount { return $account; });
        $accounts->expects($allowed ? self::exactly(2) : self::never())->method('save')->willReturnCallback(static function (MailAccount $saved) use (&$account): void { $account = $saved; });
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects($allowed ? self::once() : self::never())->method('verify')->willReturn(['stages' => [], 'errorCode' => null]);
        $this->seeder($accounts, $verifier, $mode, $dsn, $nativeHost)->seed();
        self::assertSame($allowed, $account?->smtpReady() ?? false);

        if ($allowed) {
            self::assertInstanceOf(MailAccount::class, $account);
            self::assertSame('', $account->smtpConfiguration()['username']);
            self::assertNull($account->smtpConfiguration()['password']);
            $this->seeder($accounts, $verifier, $mode, $dsn, $nativeHost)->seed();
        } else {
            self::assertNull($account);
        }
    }

    public function testUnreachableSinkStaysUnverifiedAndIsRetriedWithoutRecreation(): void
    {
        $account = null;
        $accounts = self::createMock(MailAccounts::class);
        $accounts->method('current')->willReturnCallback(static function () use (&$account): ?MailAccount { return $account; });
        $accounts->expects(self::exactly(2))->method('save')->willReturnCallback(static function (MailAccount $saved) use (&$account): void { $account = $saved; });
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::exactly(2))->method('verify')->with('mailer', 1025, 'none', '', '')->willReturnOnConsecutiveCalls(
            ['stages' => [], 'errorCode' => 'connection_failed'],
            ['stages' => [['name' => 'connect', 'status' => 'passed']], 'errorCode' => null],
        );
        $seed = $this->seeder($accounts, $verifier, 'dev', 'smtp://mailer:1025');
        $seed->seed();
        self::assertInstanceOf(MailAccount::class, $account);
        self::assertFalse($account->smtpReady());
        self::assertFalse($account->smtpActivated());
        $original = $account;
        $seed->seed();
        self::assertSame($original, $account);
        self::assertTrue($account->smtpReady());
    }

    public function testExistingOperatorAccountIsNeitherChangedNorVerifiedEvenWhenItUsesTheSink(): void
    {
        $account = MailAccount::create('Operator', 'Sender', ['host' => 'mailer', 'port' => 1025, 'encryption' => 'none', 'username' => '', 'password' => null], ['host' => '', 'port' => 993, 'encryption' => 'tls', 'username' => '', 'password' => null], new \DateTimeImmutable(), 'admin');
        $before = $account->view();
        $accounts = self::createMock(MailAccounts::class);
        $accounts->method('current')->willReturn($account);
        $accounts->expects(self::never())->method('save');
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::never())->method('verify');
        $this->seeder($accounts, $verifier, 'staging', 'smtp://mailer:1025')->seed();
        self::assertSame($before, $account->view());
    }

    public function testSinkFailureWarnsWithoutStoppingOtherSeeders(): void
    {
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willThrowException(new \Error('canary-private-transport'));
        $sink = $this->seeder($accounts, self::createStub(SmtpConnectionVerifier::class), 'dev', 'smtp://mailer:1025');
        $next = self::createMock(Seeder::class);
        $next->expects(self::once())->method('seed');
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('warning')->with('Optional starter data not seeded; run app:seed to retry.', ['seeder' => SeedSinkMailAccount::class]);
        $command = new CommandTester(new SeedCommand([$sink, $next], $logger, $this->installation()));
        self::assertSame(0, $command->execute([]));
        self::assertStringContainsString('WARNING: Optional starter data not seeded', $command->getDisplay());
        self::assertStringNotContainsString('canary-private-transport', $command->getDisplay());
    }

    public function testRequiredSeederFailuresStillStopTheCommand(): void
    {
        $required = self::createStub(Seeder::class);
        $required->method('seed')->willThrowException(new \RuntimeException('Required data failed.'));
        $command = new CommandTester(new SeedCommand([$required], new NullLogger(), $this->installation()));
        $this->expectException(\RuntimeException::class);
        $command->execute([]);
    }

    private function installation(): FreshInstallation
    {
        return new class() implements FreshInstallation {
            public function write(callable $work): mixed
            {
                return $work();
            }
        };
    }

    private function seeder(MailAccounts $accounts, SmtpConnectionVerifier $verifier, string $mode, string $dsn, string $nativeHost = ''): SeedSinkMailAccount
    {
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => $mode, 'MAIL_SINK_DSN' => $dsn]);
        $vault = self::createMock(MailCredentialVault::class);
        $vault->expects(self::never())->method('open');

        return new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, new FixedClock('2031-03-01T00:00:00Z'), $vault, $dsn, $nativeHost);
    }

    /**
     * A persona seeder over an in-memory account with the real vault and the product's SMTP and IMAP verification;
     * the transports are fakes that accept exactly the given mailbox password.
     *
     * @param \ArrayObject<string,int>|null $imapCalls
     *
     * @return array{SeedSinkMailAccount, MailAccounts, SodiumMailCredentialVault, \ArrayObject<string,int>}
     */
    private function personaSeeder(?MailAccount $account, string $password, bool $expectSaves = true, ?string $smtpError = null, string $admin = 'owner@example.invalid', string $appSecret = 'synthetic-seed-test', ?\ArrayObject $imapCalls = null): array
    {
        $store = new \ArrayObject(['account' => $account]);
        $saves = new \ArrayObject(['count' => 0]);
        $accounts = self::createStub(MailAccounts::class);
        $accounts->method('current')->willReturnCallback(static fn (): ?MailAccount => $store['account']);
        $accounts->method('save')->willReturnCallback(static function (MailAccount $saved) use ($store, $saves, $expectSaves): void {
            if (!$expectSaves) {
                throw new \LogicException('An operator account must not be saved.');
            }
            $store['account'] = $saved;
            $saves['count'] = (int) $saves['count'] + 1;
        });
        $vault = new SodiumMailCredentialVault(null, $appSecret, 'test');
        $verifier = self::createStub(SmtpConnectionVerifier::class);
        $verifier->method('verify')->willReturnCallback(static fn (string $host, int $port, string $encryption, string $user, string $secret): array => ['stages' => [], 'errorCode' => $smtpError ?? ($secret === $password ? null : 'auth_failed')]);
        $mailbox = self::createStub(SentMailbox::class);
        // With a call counter the mailbox is unreachable: SentMailbox::verify throws, as a transport failure does.
        $mailbox->method('verify')->willReturnCallback(static function () use ($imapCalls): SentMailboxFolders {
            if (!$imapCalls instanceof \ArrayObject) {
                return new SentMailboxFolders(['INBOX', 'Sent'], 'Sent', null);
            }
            $imapCalls['count'] = (int) $imapCalls['count'] + 1;

            throw new \RuntimeException('synthetic IMAP outage');
        });
        $dsn = str_replace('owner%40example.invalid', rawurlencode($admin), \sprintf(self::PERSONA_DSN, $password));
        $users = str_replace('owner@example.invalid', $admin, self::FIXTURE['MAIL_TEST_SMTP_USERS']);
        $fixture = [...self::PERSONA_FIXTURE, 'MAIL_TEST_SMTP_USERS' => $users, 'MAIL_TEST_IMAP_USERS' => $users];
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev', 'MAIL_SINK_DSN' => $dsn, ...$fixture]);
        $clock = new FixedClock('2031-03-01T00:00:00Z');
        $seed = new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, $clock, $vault, $dsn, fixture: $fixture, imapVerification: new VerifyMailAccountImap($accounts, $mailbox, $route, $clock));

        return [$seed, $accounts, $vault, $saves];
    }

    /**
     * An operator's save through the domain, as AdministerMailAccount performs it.
     *
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $smtp
     * @param array{host:string,port:int,encryption:string,username:string,password:?string} $imap
     */
    private static function edit(MailAccount $account, string $label, string $fromName, array $smtp, array $imap): void
    {
        $account->update($account->version(), $label, $fromName, $smtp, $imap, new \DateTimeImmutable(), 'user:0190-operator');
    }
}
