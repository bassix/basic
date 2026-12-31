<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumeCampaigns;
use App\Core\Fixtures\QaVolumeMail;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Mail\Application\BounceBatch;
use App\Core\Mail\Application\BounceMailbox;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailBounceCursors;
use App\Core\Mail\Application\MailDeliveryReports;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailProof;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\ProcessBounceReports;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Newsletter\Application\CampaignFailures;
use App\Core\Newsletter\Application\CampaignOutboxRows;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Application\NewsletterQuota;
use App\Core\Newsletter\Application\PlanCampaignSending;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Infrastructure\ContentSet\NewsletterSection;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\QaVolumeSession;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;

final class QaVolumeCampaignsTest extends KernelTestCase
{
    use MailerAssertionsTrait;

    private ?EntityManagerInterface $em = null;
    private ?QaVolumePlan $plan = null;

    /** @var array<string, int> */
    private array $before = [];

    protected function setUp(): void
    {
        self::bootKernel();
        $clock = new MutableClock('2026-11-25 00:00:00');
        self::getContainer()->set(Clock::class, $clock);
        MailWorker::settings(self::getContainer(), 5000);
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $this->plan = new QaVolumePlan($clock->now());

        foreach (['newsletter_subscriber', 'newsletter_campaign', 'mail_intent', 'mail_event', 'mail_delivery_report', 'messenger_messages', 'mail_archive'] as $table) {
            $this->before[$table] = (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }
    }

    public function testRetainedHistoryCountersReportsAndRealRetriesStayInert(): void
    {
        $this->activity();
        $c = self::getContainer();
        $recipients = $c->get(CampaignRecipients::class);
        $since = $this->plan()->anchor->modify('-1 hour');
        $selected = $recipients->selectedSince($since);
        $this->load();
        $this->em()->clear();
        self::assertSame(720, $this->em()->getRepository(CampaignRecipient::class)->count(['id' => array_column($this->plan()->inventories()['recipient'], 'id')]));
        self::assertSame(300, $this->addedRows('newsletter_subscriber'));
        self::assertSame($selected, $recipients->selectedSince($since));
        $rows = $this->plan()->inventories();

        foreach ($rows['campaign'] as $index => $row) {
            $campaign = $this->em()->find(Campaign::class, $row['id']);
            self::assertNotNull($campaign);
            self::assertSame('sent', $campaign->status()->value);
            self::assertSame(240, $campaign->expectedRecipients());
            self::assertSame(BlogContent::LOCALES, array_keys($campaign->content()));
            self::assertSame(['lists' => [$row['links']['list']], 'segment' => null], $campaign->target());
            self::assertEquals($row['at'], $campaign->startedAt());
            self::assertEquals($row['at']->modify('+60 seconds'), $campaign->finishedAt());

            foreach ($campaign->content() as $copy) {
                foreach ($copy as $text) {
                    self::assertStringStartsWith('[QA] ', $text);
                }
            }
            [$plain, $failed, $bounced, $delayed] = NewsletterSection::OUTCOMES[$index];
            self::assertSame(['selected' => 240, 'queued' => 0, 'sending' => 0, 'accepted' => $plain + $bounced + $delayed, 'failed' => $failed, 'suppressed' => 0, 'skipped' => 0, 'unknown' => 0], $c->get(CampaignViews::class)->counters($campaign));
            $db = $this->em()->getConnection();
            $prefix = CampaignRecipient::prefix($campaign->id) . 'r%';
            self::assertSame($plain, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent i LEFT JOIN mail_delivery_report r ON r.intent_id = i.id WHERE i.record_id LIKE ? AND i.status = 'accepted' AND r.id IS NULL", [$prefix]));

            foreach (['hard' => $bounced, 'delayed' => $delayed] as $outcome => $count) {
                self::assertSame($count, (int) $db->fetchOne('SELECT COUNT(*) FROM mail_delivery_report r JOIN mail_intent i ON i.id = r.intent_id WHERE i.record_id LIKE ? AND r.outcome = ?', [$prefix, $outcome]));
            }
            // C has 210 persisted failures; this protects totals without making the display cap a contract.
            $failures = $c->get(CampaignOutboxRows::class)->inspectRecipients($campaign->id, ['sending' => 'failed'], ['address' => false, 'subscriber' => false, 'retry' => false, 'module' => false]);
            self::assertNotNull($failures);
            self::assertSame($failed, $failures['total']);
        }

        foreach ($rows['recipient'] as $row) {
            $stored = $this->em()->find(CampaignRecipient::class, $row['id']);
            self::assertNotNull($stored);
            self::assertSame($row['links'], ['campaign' => $stored->campaignId, 'subscriber' => $stored->subscriberId]);
            self::assertSame(CampaignRecipient::refOf($stored->campaignId, $stored->id), $stored->ref);
            self::assertEquals($row['at'], $stored->createdAt);
        }

        foreach (['intent' => MailIntent::class, 'event' => MailEvent::class, 'report' => MailDeliveryReport::class] as $kind => $class) {
            foreach ($rows[$kind] as $row) {
                if (!str_contains($row['key'], ':campaign:')) {
                    continue;
                }
                $stored = $this->em()->find($class, $row['id']);
                self::assertNotNull($stored);

                if ($stored instanceof MailIntent) {
                    self::assertSame($row['data']['status'], $stored->status()->value);
                    self::assertSame($row['data']['recordId'], $stored->recordId);
                    self::assertEmpty($stored->payload());
                    self::assertEquals($row['at'], $stored->createdAt);
                } else {
                    self::assertSame($row['links']['intent'], $stored->intentId);
                    self::assertEquals($row['at'], $stored instanceof MailEvent ? $stored->at : $stored->receivedAt);
                }
            }
        }
        $db = $this->em()->getConnection();
        self::assertSame(['accepted' => 425, 'failed' => 295], array_map(intval(...), $db->fetchAllKeyValue('SELECT status, COUNT(*) FROM mail_intent WHERE id IN (?) GROUP BY status ORDER BY status', [array_column($rows['intent'], 'id')], [ArrayParameterType::STRING])));
        self::assertSame(['delayed' => 35, 'hard' => 22], array_map(intval(...), $db->fetchAllKeyValue('SELECT outcome, COUNT(*) FROM mail_delivery_report WHERE id IN (?) GROUP BY outcome ORDER BY outcome', [array_column($rows['report'], 'id')], [ArrayParameterType::STRING])));
        self::assertSame(777, $this->em()->getRepository(MailEvent::class)->count(['id' => array_column($this->plan()->inventories()['event'], 'id')]));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE address LIKE \'qa-volume-v1-%\' AND (snapshot_path IS NOT NULL OR snapshot_sha256 IS NOT NULL OR snapshot_sidecar_sha256 IS NOT NULL OR snapshot_size IS NOT NULL OR transport_account_id IS NOT NULL OR transport_fingerprint IS NOT NULL OR transport_route IS NOT NULL OR budgeted_at IS NOT NULL)'));

        foreach (['newsletter_subscriber' => ['email', 'subscriber'], 'contact_request' => ['email', 'contact'], 'mail_suppression' => ['address', 'suppression'], 'mail_intent' => ['address', 'intent'], 'mail_delivery_report' => ['address', 'report']] as $table => [$column, $kind]) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE id IN (?) AND ' . $column . ' NOT LIKE ?', [array_column($rows[$kind], 'id'), '%@example.invalid'], [ArrayParameterType::STRING]));
        }
        self::assertGreaterThan(0, $c->get(NewsletterQuota::class)->remaining());
        self::assertGreaterThan(0, intdiv($c->get(AntiSpamSettings::class)->queueMax(), 2) - $c->get(QueueBacklog::class)->queued());
        $before = $this->history();

        foreach ($rows['campaign'] as $index => $row) {
            self::assertSame(['restarted' => 0, 'skipped' => NewsletterSection::OUTCOMES[$index][1]], $c->get(CampaignFailures::class)->retry($row['id'], 'qa-test'));
        }
        self::assertSame(0, $c->get(SendWaitingConfirmations::class)());
        self::assertSame(0, $c->get(PlanCampaignSending::class)());
        self::assertSame($before, $this->history());
        self::assertSame($selected, $recipients->selectedSince($since));

        foreach (['messenger_messages', 'mail_archive'] as $table) {
            self::assertSame(0, $this->addedRows($table));
        }
        self::assertEmailCount(0);
    }

    public function testLoadedHistoryDoesNotTripBounceSafetyStop(): void
    {
        $this->activity();
        $this->load();
        $c = self::getContainer();
        $holds = $c->get(BulkMailHolds::class);
        self::assertFalse($holds->isHeld());
        self::assertNull($holds->resumedAt());
        $burst = $c->get(MailDeliveryReports::class)->bulkBurst(ProcessBounceReports::STOP_WINDOW, null);
        self::assertSame(200, $burst['sent']);
        self::assertLessThanOrEqual(2, $burst['hard']);
        self::assertLessThan(ProcessBounceReports::BURST_MIN, $burst['hard']);
        self::assertLessThan(ProcessBounceReports::BURST_SHARE, $burst['hard'] / $burst['sent']);
        $campaigns = $this->plan()->inventories()['campaign'];
        self::assertLessThan($campaigns[1]['at'], $campaigns[0]['at']);
        self::assertLessThan($campaigns[2]['at'], $campaigns[1]['at']);
        $prefix = CampaignRecipient::prefix($campaigns[2]['id']) . 'r%';
        self::assertSame(1, (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM mail_delivery_report r JOIN mail_intent i ON i.id = r.intent_id WHERE i.record_id LIKE ? AND r.outcome = ?', [$prefix, MailDeliveryReport::HARD]));
        $failures = $c->get(CampaignOutboxRows::class)->inspectRecipients($campaigns[2]['id'], ['sending' => 'failed'], ['address' => false, 'subscriber' => false, 'retry' => false, 'module' => false]);
        self::assertNotNull($failures);
        self::assertGreaterThan(50, $failures['total']);

        $account = MailAccount::create('QA bounce probe', 'QA sender', ['host' => 'smtp.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => 'qa', 'password' => null], ['host' => 'imap.example.invalid', 'port' => 993, 'encryption' => 'tls', 'username' => 'qa@example.invalid', 'password' => null], $c->get(Clock::class)->now(), 'qa-test');
        $account->markVerified('imap');
        $accounts = $this->createMock(MailAccounts::class);
        $accounts->expects(self::once())->method('current')->willReturn($account);
        $mailbox = $this->createMock(BounceMailbox::class);
        $mailbox->expects(self::once())->method('read')->with($account, null, 0, ProcessBounceReports::BATCH)->willReturn(new BounceBatch(7, [], 0, false, false));
        $process = new ProcessBounceReports($accounts, $mailbox, $c->get(MailIntents::class), $c->get(MailDeliveryReports::class), $c->get(MailSuppressions::class), new DsnParser(), $c->get(MailBounceCursors::class), $holds, $c->get(Clock::class), new NullLogger(), $c->get(ForgetMailRecords::class), $c->get(MailProof::class));
        self::assertSame(['matched' => 0, 'unmatched' => 0, 'blocked' => 0, 'safetyStop' => false], $process->run());
        self::assertFalse($holds->isHeld());
        self::assertNull($holds->resumedAt());
    }

    public function testCampaignRollbackAndRecoveryPreserveCompletedHistoryAndAnchor(): void
    {
        $this->activity();
        $rows = $this->plan()->inventories();
        $first = $rows['campaign'][2];
        $second = $rows['campaign'][1];
        $progress = $this->progress(function () use ($second): void {
            foreach ($this->em()->getUnitOfWork()->getScheduledEntityInsertions() as $entity) {
                if ($entity instanceof Campaign && $entity->id === $second['id']) {
                    $this->em()->flush();

                    throw new \DomainException('Interrupted second campaign after flush.');
                }
            }
        });

        try {
            $this->adopter()->load($this->plan(), $progress);
            self::fail('The interruption was ignored.');
        } catch (\DomainException $error) {
            self::assertSame('Interrupted second campaign after flush.', $error->getMessage());
        }
        self::assertSame(1, $this->addedRows('newsletter_campaign'));
        self::assertSame(240, $this->addedRows('mail_intent'));
        self::assertSame(251, $this->addedRows('mail_event'));
        self::assertSame(11, $this->addedRows('mail_delivery_report'));
        self::assertSame('complete', $progress->state($first['key']));
        self::assertSame('planned', $progress->state($second['key']));
        $manager = self::getContainer()->get(ManagerRegistry::class)->resetManager();
        self::assertInstanceOf(EntityManagerInterface::class, $manager);
        $this->em = $manager;
        $burst = self::getContainer()->get(MailDeliveryReports::class)->bulkBurst(ProcessBounceReports::STOP_WINDOW, null);
        self::assertSame(['hard' => 1, 'sent' => 30], $burst);
        self::assertLessThan(ProcessBounceReports::BURST_MIN, $burst['hard']);
        self::assertLessThan(ProcessBounceReports::BURST_SHARE, $burst['hard'] / $burst['sent']);
        // An operator deletion in the completed campaign must survive recovery and completed reruns.
        $recipient = array_find($rows['recipient'], static fn (array $row): bool => $row['links']['campaign'] === $first['id']);
        self::assertNotNull($recipient);
        $deleted = $this->em()->find(CampaignRecipient::class, $recipient['id']);
        self::assertNotNull($deleted);
        $this->em()->remove($deleted);
        $this->em()->flush();
        $this->em()->getConnection()->executeStatement('UPDATE newsletter_campaign SET name = ? WHERE id = ?', ['Operator history label', $first['id']]);
        $this->plan = new QaVolumeReadProgress($this->em())->plan($this->plan()->anchor->modify('+1 year'));
        self::assertSame('2026-11-25', $this->plan()->anchor->format('Y-m-d'));
        $this->load();
        $before = $this->history();
        $this->load();
        self::assertSame($before, $this->history());
        self::assertSame('Operator history label', $this->em()->find(Campaign::class, $first['id'])?->name());
        self::assertNull($this->em()->find(CampaignRecipient::class, $deleted->id));
        self::assertSame(719, $this->em()->getRepository(CampaignRecipient::class)->count(['id' => array_column($this->plan()->inventories()['recipient'], 'id')]));
        self::assertSame(720, $this->em()->getRepository(MailIntent::class)->count(['id' => array_column($this->plan()->inventories()['intent'], 'id')]));
    }

    #[DataProvider('collisionKinds')]
    public function testPreflightRefusesForeignHistoryWithoutReceipts(string $kind): void
    {
        $rows = $this->plan()->inventories();
        $row = $rows[$kind][0];
        $record = match ($kind) {
            'campaign'  => new Campaign($row['id'], 'Foreign', [], 'foreign', $row['at']),
            'recipient' => new CampaignRecipient($this->plan()->uuid('foreign', $kind), $row['links']['campaign'], $row['links']['subscriber'], $row['data']['ref'], $row['at']),
            'intent'    => new QaVolumeMail()->records($this->plan(), $row, '[QA] History')[0],
            'event'     => new MailEvent($row['id'], $row['links']['intent'], 'sending', 'accepted', $row['at']),
            'report'    => new MailDeliveryReport($this->plan()->uuid('foreign', $kind), hash('sha256', $row['links']['intent']), $row['links']['intent'], $row['data']['address'], 'hard', '5.1.1', $row['at']),
            default     => throw new \LogicException('Unknown history kind.'),
        };
        $before = $this->em()->getRepository(FixtureLoad::class)->count([]);
        $this->em()->persist($record);
        $this->em()->flush();

        try {
            $this->adopter()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
            self::fail('Foreign history was accepted.');
        } catch (\DomainException) {
            self::assertSame($before, $this->em()->getRepository(FixtureLoad::class)->count([]));
            self::assertSame(1, $this->em()->getRepository($record::class)->count(['id' => $record->id]));
        }
    }

    /** @return iterable<array{string}> */
    public static function collisionKinds(): iterable
    {
        foreach (['campaign', 'recipient', 'intent', 'event', 'report'] as $kind) {
            yield [$kind];
        }
    }

    private function addedRows(string $table): int
    {
        return (int) $this->em()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table) - $this->before[$table];
    }

    private function em(): EntityManagerInterface
    {
        return $this->em ?? throw new \LogicException('Test entity manager is not initialized.');
    }

    private function plan(): QaVolumePlan
    {
        return $this->plan ?? throw new \LogicException('Test plan is not initialized.');
    }

    private function activity(): void
    {
        new QaVolumeActivity($this->em())->load($this->plan(), $this->progress());
    }

    private function load(): void
    {
        $this->adopter()->preflight($this->plan(), new QaVolumeReadProgress($this->em()));
        $this->adopter()->load($this->plan(), $this->progress());
    }

    private function adopter(): QaVolumeCampaigns
    {
        return new QaVolumeCampaigns($this->em(), new QaVolumeMail());
    }

    private function progress(?\Closure $fence = null): QaVolumeProgress
    {
        $progress = new QaVolumeProgress($this->em(), new DoctrineTransaction($this->em()), $fence ?? static function (): void {});
        QaVolumeSession::start($progress, $this->plan(), $this->em());

        return $progress;
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function history(): array
    {
        $history = [];

        foreach (['newsletter_campaign', 'newsletter_campaign_recipient', 'mail_intent', 'mail_event', 'mail_delivery_report', 'fixture_load'] as $table) {
            $history[$table] = $this->em()->getConnection()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id');
        }

        return $history;
    }
}
