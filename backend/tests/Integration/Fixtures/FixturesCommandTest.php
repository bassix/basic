<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Term;
use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Application\Registrations;
use App\Core\CustomerAccount\Application\RegistrationStatus;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\FixturesCommand;
use App\Core\Fixtures\FixtureStatistics;
use App\Core\Fixtures\SetDemo;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Records\FreshInstallation;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\RecordingDemoBackup;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
#[Group('serial')]
final class FixturesCommandTest extends KernelTestCase
{
    public function testContentInspectionIsReadOnlyAndNamesTheTargetWithoutConnectionCredentials(): void
    {
        $this->command();
        $state = self::getContainer()->get(FixtureSafety::class)->inspect();
        self::assertSame('test', $state['environment']);
        self::assertNotEmpty($state['database']);
        self::assertFalse($state['backupRequired']);
        self::assertSame(array_fill_keys([
            'managed_page', 'blog_post', 'blog_term', 'media_asset',
            'legal_revision', 'contact_request', 'customer', 'customer_number', 'customer_number_change', 'customer_registration',
            'app_user', 'fixture_load', 'contact_activity', 'contact_attachment',
            'contact_deletion', 'contact_reply', 'insights_daily', 'operators',
            'post_comment', 'settings', 'mail_account', 'mail_archive', 'mail_content_erasure',
            'mail_delivery_report', 'mail_event', 'mail_intent', 'mail_suppression',
            'newsletter_campaign', 'newsletter_campaign_recipient', 'newsletter_consent', 'newsletter_erasure',
            'newsletter_list', 'newsletter_list_member', 'newsletter_segment', 'newsletter_subscriber',
        ], 0), $state['counts']);
        self::assertArrayNotHasKey('password', $state);
        self::assertArrayNotHasKey('url', $state);
        $this->assertNotImported();

        $db = self::getContainer()->get(EntityManagerInterface::class)->getConnection();
        $db->insert('customer_number', ['issued' => 'RETIRED']);
        $after = self::getContainer()->get(FixtureSafety::class)->inspect();
        self::assertTrue($after['backupRequired']);
        self::assertSame(['customer_number' => 1], array_filter($after['counts'], static fn (int $rows): bool => 0 !== $rows));
    }

    public function testEmptyDatabaseRefusesWithoutForceAndImportsAfterInteractiveConfirmation(): void
    {
        $command = $this->command();
        self::assertSame(1, $command->execute(['set' => 'demo'], ['interactive' => false]));
        self::assertStringContainsString('requires --force', $command->getDisplay());
        $this->assertNotImported();
        $command->setInputs(['wrong']);
        self::assertSame(1, $command->execute(['set' => 'demo'], ['interactive' => true]));
        $this->assertNotImported();
        $command->setInputs(['test']);
        self::assertSame(0, $command->execute(['set' => 'demo'], ['interactive' => true]));
        self::assertStringContainsString('Empty database: no backup needed.', $command->getDisplay());
        self::assertStringContainsString('Blog demo imported.', $command->getDisplay());
    }

    public function testStackGuardIsRequestedOnlyAfterConfirmationAndBackupAndBeforeWrites(): void
    {
        $backup = new RecordingDemoBackup();
        $command = $this->command($backup);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new FixtureLoad('previous-demo'));
        $entities->flush();
        $args = ['set' => 'demo', '--stack-guard' => true];

        foreach ([['set' => 'unknown-set'] + $args, ['--overwrite' => true] + $args, ['--no-activity' => true] + $args, $args] as $invalid) {
            self::assertNotSame(0, $command->execute($invalid, ['interactive' => false]));
            self::assertStringNotContainsString('fixture: ready', $command->getDisplay());
        }
        $command->setInputs(['confirm wrong']);
        self::assertSame(1, $command->execute($args, ['interactive' => true]));
        self::assertStringNotContainsString('fixture: ready', $command->getDisplay());
        self::assertSame(0, $backup->calls);
        $backup->fail = true;
        self::assertSame(1, $command->execute($args + ['--force' => true]));
        self::assertStringNotContainsString('fixture: ready', $command->getDisplay());
        self::assertSame(1, $backup->calls);
        $backup->fail = false;
        $command->setInputs(['confirm test']);
        self::assertSame(1, $command->execute($args, ['interactive' => true]));
        self::assertStringContainsString('fixture: ready', $command->getDisplay());
        $this->assertNotImported();
        $command->setInputs(['confirm test', 'guarded']);
        self::assertSame(0, $command->execute($args, ['interactive' => true]));
        self::assertNotNull($entities->find(FixtureLoad::class, BlogDemo::RECEIPT));
    }

    public function testForceAutomaticallyBacksUpExistingContentBeforeImport(): void
    {
        $backup = new RecordingDemoBackup();
        $command = $this->command($backup);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new Term(Uuid::v7()->toRfc4122()));
        $entities->flush();
        self::assertSame(0, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        self::assertStringContainsString('Backup: /private/test-only-demo-backup.tar.gz', $command->getDisplay());
        self::assertNotNull($entities->find(FixtureLoad::class, BlogDemo::RECEIPT));
    }

    public function testExplicitForceImportsAnEmptyDatabase(): void
    {
        $command = $this->command();
        self::assertSame(0, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertStringContainsString('Empty database: no backup needed.', $command->getDisplay());
        self::assertSame(26, self::getContainer()->get(EntityManagerInterface::class)->getRepository(Post::class)->count([]));
    }

    public function testProductionWarnsButAllowsTheExplicitlyConfirmedImport(): void
    {
        $container = self::getContainer();
        $command = new FixturesCommand($container->get(BlogDemo::class), new FixtureSafety($container->get(EntityManagerInterface::class), 'prod'), new RecordingDemoBackup(), $container->get(SetDemo::class), $container->get(SeedSinkMailAccount::class), $container->get(FixtureStatistics::class), $container->get(FreshInstallation::class));
        $input = new ArrayInput([]);
        $input->setInteractive(false);
        $output = new BufferedOutput();
        self::assertSame(1, $command($input, $output, 'demo', false));
        $diagnostics = $output->fetch();
        self::assertStringContainsString('Symfony runtime: prod; database:', $diagnostics);
        self::assertStringContainsString('runtime uses production configuration', $diagnostics);
        self::assertStringContainsString('explicit --force', $diagnostics);
        self::assertStringNotContainsString('production database', $diagnostics);
        self::assertSame(1, $command($input, $output, 'demo', stackGuard: true));
        self::assertStringNotContainsString('fixture: ready', $output->fetch());
        $this->assertNotImported();
        self::assertSame(0, $command($input, $output, 'demo', true));
        self::assertStringContainsString('Warning:', $output->fetch());
        self::assertSame(26, $container->get(EntityManagerInterface::class)->getRepository(Post::class)->count([]));
    }

    public function testOnlyTheInitialAdministratorIsExcludedFromTheContentCount(): void
    {
        $container = self::getContainer();
        $entities = $container->get(EntityManagerInterface::class);
        CustomerNumberRegister::forgetRetired($entities->getConnection());
        $now = $container->get(Clock::class)->now();
        $entities->persist(User::active(Uuid::v7()->toRfc4122(), EmailAddress::fromString('initial@example.invalid'), [Profile::Admin], 'test-only-hash', 'en', $now->modify('-1 hour')));
        $entities->flush();
        self::assertFalse($container->get(FixtureSafety::class)->inspect()['backupRequired']);
        $entities->persist(User::active(Uuid::v7()->toRfc4122(), EmailAddress::fromString('editor@example.invalid'), [Profile::Editorial], 'test-only-hash', 'en', $now));
        $entities->flush();
        $state = $container->get(FixtureSafety::class)->inspect();
        self::assertTrue($state['backupRequired']);
        self::assertSame(1, $state['counts']['app_user']);
        self::assertStringNotContainsString('example.invalid', json_encode($state, \JSON_THROW_ON_ERROR));
    }

    /** Issue 2868: customers are records of people, and a database that holds nothing else is saved before an import as well. */
    public function testADatabaseThatHoldsOnlyCustomersIsSavedBeforeAnImport(): void
    {
        $backup = new RecordingDemoBackup();
        $command = $this->command($backup);
        $container = self::getContainer();
        $company = ['kind' => CustomerKind::Company, 'companyName' => 'Example GmbH', 'vatId' => null];
        $container->get(People::class)->add(Customer::created(Uuid::v7()->toRfc4122(), $company, Source::Staff, null, $container->get(Clock::class)->now()), null);
        $state = $container->get(FixtureSafety::class)->inspect();
        self::assertTrue($state['backupRequired']);
        self::assertSame(['customer' => 1, 'customer_number' => 1], array_filter($state['counts'], static fn (int $rows): bool => 0 !== $rows));
        self::assertSame(0, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        self::assertStringNotContainsString('Empty database', $command->getDisplay());
    }

    /** Review round 1 of issue 2868: somebody who registered and has not confirmed yet is a record of a person without a customer. */
    public function testADatabaseThatHoldsOnlyARegistrationIsSavedBeforeAnImport(): void
    {
        $backup = new RecordingDemoBackup();
        $command = $this->command($backup);
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $waiting = new Registration(Uuid::v7()->toRfc4122(), 'waiting@example.org', null, null, 'en', RegistrationStatus::Pending, 1, hash('sha256', 'test-only'), $now->modify('+48 hours'), $now, $now);
        $container->get(Registrations::class)->store($waiting, null);
        $state = $container->get(FixtureSafety::class)->inspect();
        self::assertTrue($state['backupRequired']);
        self::assertSame(['customer_registration' => 1], array_filter($state['counts'], static fn (int $rows): bool => 0 !== $rows));
        self::assertStringNotContainsString('waiting@', json_encode($state, \JSON_THROW_ON_ERROR));
        self::assertSame(0, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        self::assertStringNotContainsString('Empty database', $command->getDisplay());
    }

    public function testVisitsAloneRequireBackupBeforeForceCanWrite(): void
    {
        $backup = new RecordingDemoBackup();
        $backup->fail = true;
        $command = $this->command($backup);
        $db = self::getContainer()->get(EntityManagerInterface::class)->getConnection();
        $db->insert('insights_daily', ['day' => '2026-12-01', 'metric' => 'visits', 'bucket' => 'all', 'hits' => 1], ['string', 'string', 'string', 'integer']);
        self::assertSame(['insights_daily' => 1], array_filter(self::getContainer()->get(FixtureSafety::class)->inspect()['counts'], static fn (int $rows): bool => 0 !== $rows));
        self::assertSame(1, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        $this->assertNotImported();
    }

    public function testSiteSettingsRequireBackupEvenWithOnlyTheInitialAdministrator(): void
    {
        $backup = new RecordingDemoBackup();
        $backup->fail = true;
        $command = $this->command($backup);
        $container = self::getContainer();
        $entities = $container->get(EntityManagerInterface::class);
        $entities->persist(User::active(Uuid::v7()->toRfc4122(), EmailAddress::fromString('initial@example.invalid'), [Profile::Admin], 'test-only-hash', 'en', $container->get(Clock::class)->now()));
        $entities->persist(new Settings('Custom site', 'en', Settings::LOCALES, 'UTC', legalShowTemplateNotice: false));
        $entities->flush();

        self::assertSame(['settings' => 1], array_filter($container->get(FixtureSafety::class)->inspect()['counts'], static fn (int $rows): bool => 0 !== $rows));
        self::assertSame(1, $command->execute(['set' => 'web-agency', '--force' => true, '--overwrite' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        $entities->clear();
        self::assertFalse($entities->find(Settings::class, 1)?->legalShowTemplateNotice);
        self::assertSame(0, $entities->getRepository(FixtureLoad::class)->count([]));
    }

    public function testBackupFailureNamesTheAllowlistedCause(): void
    {
        $backup = new RecordingDemoBackup();
        $backup->fail = true;
        $backup->cause = 'the sqlite dump failed: database busy or locked (exit code 1)';
        $command = $this->command($backup);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new FixtureLoad('previous-demo'));
        $entities->flush();
        self::assertSame(1, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertStringContainsString('Backup failed; no demo data was imported. Cause: the sqlite dump failed: database busy or locked (exit code 1).', $command->getDisplay());
    }

    public function testBackupFailurePreventsAllImportWritesAndNeverPrintsItsRawError(): void
    {
        $backup = new RecordingDemoBackup();
        $backup->fail = true;
        $command = $this->command($backup);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new FixtureLoad('previous-demo'));
        $entities->flush();
        self::assertSame(1, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(1, $backup->calls);
        self::assertStringContainsString('Backup failed; no demo data was imported.', $command->getDisplay());
        self::assertStringNotContainsString('test-only-backup-secret-canary', $command->getDisplay());
        $this->assertNotImported();
        $backup->fail = false;
        self::assertSame(0, $command->execute(['set' => 'demo', '--force' => true], ['interactive' => false]));
        self::assertSame(2, $backup->calls);
        self::assertNotNull($entities->find(FixtureLoad::class, BlogDemo::RECEIPT));
    }

    private function command(?RecordingDemoBackup $backup = null): CommandTester
    {
        $kernel = self::bootKernel();
        // Concurrent writers commit outside DAMA. Their retired numbers survive customer cleanup.
        CustomerNumberRegister::forgetRetired(self::getContainer()->get(EntityManagerInterface::class)->getConnection());
        self::getContainer()->set(DemoBackup::class, $backup ?? new RecordingDemoBackup());

        return new CommandTester(new Application($kernel)->find('app:fixtures'));
    }

    private function assertNotImported(): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        self::assertSame(0, $entities->getRepository(Post::class)->count([]));
        self::assertNull($entities->find(FixtureLoad::class, BlogDemo::RECEIPT));
    }

}
