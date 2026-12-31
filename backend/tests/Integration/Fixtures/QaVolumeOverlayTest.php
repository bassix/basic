<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Domain\Post;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\FixtureStatistics;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumeAdmission;
use App\Core\Fixtures\QaVolumeCampaigns;
use App\Core\Fixtures\QaVolumeCommand;
use App\Core\Fixtures\QaVolumeLoader;
use App\Core\Fixtures\QaVolumeMedia;
use App\Core\Fixtures\QaVolumePages;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Media\Application\MediaAdmin;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\DoctrineMediaAdmin;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Media\Infrastructure\MediaRegenerator;
use App\Core\Media\Infrastructure\VerifiedMediaFiles;
use App\Core\Newsletter\Application\CampaignFailures;
use App\Core\Newsletter\Application\NewsletterQuota;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\ContentSet\NewsletterSection;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\ModuleState;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StorageRecords;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;
use Symfony\Component\Console\Output\BufferedOutput;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\MessageBusInterface;

final class QaVolumeOverlayTest extends KernelTestCase
{
    use MailerAssertionsTrait;

    private string $storage = '';
    private bool $backupFails = true;
    private bool $interrupt = true;
    private int $backups = 0;

    protected function tearDown(): void
    {
        if ('' !== $this->storage) {
            new Filesystem()->remove($this->storage);
        }
        parent::tearDown();
    }

    public function testCompleteCommandBackupRefusalRecoveryAndPreservingRerun(): void
    {
        $c = self::getContainer();
        $clock = new MutableClock('2026-11-25 00:00:00');
        $c->set(Clock::class, $clock);
        $em = $c->get(EntityManagerInterface::class);
        $plan = new QaVolumePlan($clock->now());
        $rows = $plan->inventories();
        $this->storage = \dirname(__DIR__, 3) . '/var/qa-overlay-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($this->storage . '/var/data/backups', 0o700);
        $path = $this->storage . '/var/data/backups/verified';
        file_put_contents($path, 'test-only-verified-paired-backup');
        chmod($path, 0o600);
        $backup = self::createStub(DemoBackup::class);
        $backup->method('create')->willReturnCallback(function () use ($path): string {
            ++$this->backups;

            if ($this->backupFails) {
                throw new \RuntimeException('Private backup failure canary');
            }

            return $path;
        });
        $admission = new QaVolumeAdmission(new FixtureSafety($em, 'prod'), $em, $backup, 'dev', $this->storage);
        $locks = $c->get('app.qa_volume_lock_factory');
        self::assertInstanceOf(LockFactory::class, $locks);
        $loader = new QaVolumeLoader($admission, $em, $c->get(Transaction::class), $clock, $locks);
        $command = new QaVolumeCommand($admission, $clock, $loader, $c->get(QaVolumeActivity::class), $c->get(QaVolumeCampaigns::class), $this->media($em), $c->get(QaVolumePages::class), $em, $c->get(FixtureStatistics::class));
        $output = new BufferedOutput();

        // Each missing installation prerequisite refuses before backup and the first anchor.
        $initial = $this->snapshot($em);
        $contender = $locks->createLock(QaVolumeLoader::LOCK, 900, autoRelease: false);
        self::assertTrue($contender->acquire());
        self::assertNull($contender->getRemainingLifetime());

        try {
            self::assertSame(1, $command($output, target: 'dev', force: true));
            self::assertStringContainsString('another import is running', $output->fetch());
        } finally {
            $contender->release();
        }
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('initialize site settings', $output->fetch());
        self::assertSame($initial, $this->snapshot($em));
        $c->get(SettingsSeeder::class)->seed();
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('initialize site settings', $output->fetch());
        self::assertSame(0, $this->backups);
        $c->get(DefaultNewsletterListSeeder::class)->seed();
        $c->get(NavigationSeeder::class)->seed();
        $c->get(OperatorSeeder::class)->seed();
        MailWorker::settings($c, 5000);
        $foreign = new MailSuppression($plan->uuid('foreign', 'suppression'), 'operator@example.invalid', 'manual', '', $plan->anchor);
        $em->persist($foreign);
        $em->persist(User::active($plan->uuid('foreign', 'staff'), EmailAddress::fromString('qa-staff@example.invalid'), [Profile::Editorial], 'test-only-hash', 'en', $plan->anchor));
        $config = ['host' => 'mail.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
        $em->persist(MailAccount::create('Operator account', 'Operator', $config, $config, $plan->anchor, 'test'));
        $em->persist(new ModuleState('qa-sentinel', false, $plan->anchor));
        $em->flush();
        $before = $this->snapshot($em);
        self::assertSame(0, $command($output, dryRun: true, target: 'dev'));
        self::assertSame(1, $command($output, target: 'local', force: true));
        self::assertSame(1, $command($output, target: 'dev'));
        self::assertSame(0, $this->backups);
        self::assertSame($before, $this->snapshot($em));
        $output->fetch();

        $progress = new QaVolumeProgress($em, $c->get(Transaction::class), static function (): void {});

        try {
            $progress->start($plan, $admission);
            self::fail('An inactive admission opened the writable gate.');
        } catch (\LogicException) {
            self::assertSame($before, $this->snapshot($em));
        }
        $write = static function (): never { self::fail('Unadmitted write ran.'); };

        foreach ([
            static fn () => $progress->database('unadmitted', $write),
            static fn () => $progress->filesystem('unadmitted', $write, static function (): void {}),
        ] as $attempt) {
            try {
                $attempt();
                self::fail('Unadmitted item API was writable.');
            } catch (\LogicException) {
                self::assertSame($before, $this->snapshot($em));
            }
        }
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('backup failed', $output->fetch());
        self::assertSame($before, $this->snapshot($em));
        $this->backupFails = false;
        self::assertSame(1, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('partial owned work may remain', $output->fetch());
        // A failed ORM transaction closes its manager; a new command invocation starts with a fresh one.
        self::assertFalse($em->isOpen());
        $c->get(ManagerRegistry::class)->resetManager();
        $read = new QaVolumeReadProgress($em);
        self::assertFalse($read->completed());
        self::assertSame('in-progress', $read->state($rows['asset'][0]['key']));
        $asset = $em->find(MediaAsset::class, $rows['asset'][0]['id']);
        self::assertNotNull($asset);
        self::assertSame('ready', $asset->status);
        self::assertNull($asset->key);
        $clock->advance(86400 * 30);
        $status = $command($output, target: 'dev', force: true);
        $display = $output->fetch();
        self::assertSame(0, $status, $display);
        self::assertStringContainsString('QA volume complete:', $display);
        self::assertTrue($read->completed());
        self::assertEquals($plan->anchor, $read->plan($clock->now())->anchor);
        self::assertSame(3, $this->backups);

        foreach (['contact' => ContactRequest::class, 'subscriber' => Subscriber::class, 'membership' => ListMembership::class, 'recipient' => CampaignRecipient::class, 'asset' => MediaAsset::class, 'content' => Post::class, 'intent' => MailIntent::class] as $kind => $class) {
            self::assertSame(\count($rows[$kind]), $em->getRepository($class)->count(['id' => array_column($rows[$kind], 'id')]));
        }
        $verified = new VerifiedMediaFiles($this->storage);

        foreach ($rows['asset'] as $row) {
            $stored = $em->find(MediaAsset::class, $row['id']);
            self::assertNotNull($stored);
            self::assertFileExists($verified->path($stored->id, $stored->hash));
            self::assertNotEmpty($verified->variants($stored->id, $stored->hash, $stored->variants));
            self::assertNull($c->get(MediaReferences::class)->publicImage($stored->id, 'en'));
        }

        foreach ($rows['content'] as $row) {
            self::assertNull($c->get(PageContent::class)->published($row['id'], 'en'));
        }

        foreach ($em->getRepository(MailIntent::class)->findBy(['id' => array_column($rows['intent'], 'id')]) as $intent) {
            self::assertContains($intent->status()->value, ['accepted', 'failed']);
            self::assertEmpty($intent->payload());
            self::assertNull($intent->snapshotPath());
            self::assertNull($intent->snapshotSha256());
            self::assertNull($intent->snapshotSidecarSha256());
            self::assertNull($intent->snapshotSize());
        }

        foreach ($em->getRepository(Subscriber::class)->findBy(['id' => array_column($rows['subscriber'], 'id')]) as $subscriber) {
            self::assertNull($subscriber->confirmHash());
        }
        self::assertGreaterThan(0, $c->get(NewsletterQuota::class)->remaining());
        self::assertGreaterThan(0, intdiv($c->get(AntiSpamSettings::class)->queueMax(), 2) - $c->get(QueueBacklog::class)->queued());
        $loaded = $this->snapshot($em);

        foreach ($rows['campaign'] as $index => $row) {
            self::assertSame(['restarted' => 0, 'skipped' => NewsletterSection::OUTCOMES[$index][1]], $c->get(CampaignFailures::class)->retry($row['id'], 'qa-test'));
        }
        self::assertSame(0, $c->get(SendWaitingConfirmations::class)());
        $afterRetry = $this->snapshot($em);

        foreach (['settings', 'operators', 'app_user', 'mail_account', 'module_state', 'messenger_messages', 'mail_archive'] as $table) {
            self::assertSame($before[$table], $loaded[$table], $table);
            self::assertSame($loaded[$table], $afterRetry[$table], $table);
        }
        self::assertSame($loaded['mail_intent'], $afterRetry['mail_intent']);
        self::assertSame([], glob($this->storage . '/private/work/*'));
        self::assertEmailCount(0);

        $lifted = $em->find(MailSuppression::class, $rows['suppression'][0]['id']);
        self::assertNotNull($lifted);
        $lifted->lift($clock->now(), 'operator');
        $asset->title = ['en' => 'Operator preserved'];
        $deleted = $em->find(ContactRequest::class, $rows['contact'][0]['id']);
        self::assertNotNull($deleted);
        $em->remove($deleted);
        $em->flush();
        $edited = $this->snapshot($em);
        $this->backupFails = true;
        self::assertSame(0, $command($output, target: 'dev', force: true));
        self::assertStringContainsString('nothing refilled', $output->fetch());
        self::assertSame(3, $this->backups);
        self::assertSame($edited, $this->snapshot($em));
        self::assertSame('Operator preserved', $asset->title['en']);
        self::assertNull($em->find(ContactRequest::class, $deleted->id));
        self::assertFalse($lifted->isActive());
        self::assertNotNull($em->find(MailSuppression::class, $foreign->id));
    }

    private function media(EntityManagerInterface $em): QaVolumeMedia
    {
        $c = self::getContainer();
        $bus = $this->createMock(MessageBusInterface::class);
        $bus->expects(self::never())->method('dispatch');
        $lock = new MediaWriteLock($this->storage);
        $files = new VerifiedMediaFiles($this->storage);
        $records = StorageRecords::at($em, $this->storage);
        $admin = new DoctrineMediaAdmin($em, $lock, [], $this->storage, new NullLogger(), $records, \App\Tests\Support\MediaNames::plain());
        $interrupted = self::createStub(MediaAdmin::class);
        $interrupted->method('importFixtureMetadata')->willReturnCallback(function (string $id, array $patch) use ($admin): ?array {
            $result = $admin->importFixtureMetadata($id, $patch);

            if ($this->interrupt) {
                $this->interrupt = false;

                throw new \RuntimeException('Interrupted before the outer metadata transaction committed.');
            }

            return $result;
        });
        $pipeline = new MediaPipeline($em, $bus, new GdConversion(), $lock, $this->storage, $c->get(SiteBrandReader::class), $c->get(Clock::class), $records, $c->get(Transaction::class), new NullLogger());
        $regenerator = new MediaRegenerator($em, $bus, new GdConversion(), $lock, $files, $this->storage, $c->get(Clock::class));

        return new QaVolumeMedia($em, $c->get(Trees::class), $lock, $pipeline, $regenerator, $interrupted, $files, $this->storage);
    }

    /**
     * @return array<string, list<array<string, mixed>>>
     *
     * @phpstan-impure
     */
    private function snapshot(EntityManagerInterface $em): array
    {
        $snapshot = [];
        $db = $em->getConnection();

        foreach ($db->createSchemaManager()->introspectTableNames() as $name) {
            $table = $name->toSQL($db->getDatabasePlatform());
            $snapshot[$name->getUnqualifiedName()->toString()] = TableSnapshot::rows($db->fetchAllAssociative('SELECT * FROM ' . $table));
        }

        return $snapshot;
    }
}
