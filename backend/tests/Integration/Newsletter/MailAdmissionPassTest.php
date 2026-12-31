<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Newsletter\Application\CampaignFailures;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\NewsletterQuota;
use App\Core\Newsletter\Application\PlanCampaignSending;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Application\WriteCampaign;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CampaignFixtures;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\SharedLockInterface;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class MailAdmissionPassTest extends KernelTestCase
{
    use CampaignFixtures;

    private const int QUEUE_MAX = 100;
    private const int REDUCED_QUEUE_MAX = 2;
    private const int SITE_MAIL_LIMIT = 5000;
    private const int EXPIRED_QUOTA_SECONDS = 7200;
    private const int FIXTURE_SPACING_SECONDS = 1;

    private MutableClock $clock;
    private Connection $db;
    private EntityManagerInterface $em;
    private LockFactory $contenders;
    private int $admissions = 0;
    private int $queueLimit = self::QUEUE_MAX;

    /** @var (\Closure(int): void)|null */
    private ?\Closure $compete = null;

    protected function setUp(): void
    {
        parent::setUp();
        self::bootKernel();
        $c = self::getContainer();
        $this->clock = new MutableClock('2031-03-04T10:00:00Z');
        $c->set(Clock::class, $this->clock);
        $this->em = $c->get(EntityManagerInterface::class);
        $this->db = $this->em->getConnection();
        $this->contenders = new LockFactory(new InMemoryStore());
        $this->installAdmissionProbe();
    }

    public function testEachHolderYieldsAdmissionAndRechecksBeforeWriting(): void
    {
        $c = self::getContainer();
        $settings = self::createStub(AntiSpamSettings::class);
        $settings->method('queueMax')->willReturnCallback(fn (): int => $this->queueLimit);
        $c->set(AntiSpamSettings::class, $settings);
        $c->get(SettingsSeeder::class)->seed();
        MailWorker::settings($c, self::SITE_MAIL_LIMIT);
        $account = MailAccount::create('Mailbox', 'Sender', [
            'host'       => 'smtp.example.test',
            'port'       => 587,
            'encryption' => 'starttls',
            'username'   => 'smtp',
            'password'   => null,
        ], [
            'host'       => 'imap.example.test',
            'port'       => 993,
            'encryption' => 'tls',
            'username'   => 'imap',
            'password'   => null,
        ], $this->clock->now(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        $c->get(MailAccounts::class)->save($account);

        $this->waitingConfirmations();
        $this->campaignChunks();
        $this->failedRecipients();
    }

    private function waitingConfirmations(): void
    {
        $rows = [];

        foreach (['first', 'changed', 'last'] as $name) {
            $id = self::subscriber($name . '@example.org', status: 'pending');
            $rows[] = $id;
            $this->em->persist(new ConsentRecord(
                Uuid::v7()->toRfc4122(),
                $id,
                ConsentRecord::PURPOSE_NEWSLETTER,
                ConsentRecord::REQUESTED,
                'v1',
                'en',
                ConsentRecord::SOURCE_FORM,
                $this->clock->now(),
            ));
            // unmailed() orders by creation time; equal timestamps have no portable order across engines.
            $this->clock->advance(self::FIXTURE_SPACING_SECONDS);
        }
        $this->em->flush();
        $this->compete = function (int $item) use ($rows): void {
            if (2 === $item) {
                $this->db->update('newsletter_subscriber', ['status' => 'blocked'], ['id' => $rows[1]]);
            }
        };
        $send = self::getContainer()->get(SendWaitingConfirmations::class);
        self::assertSame(2, $send());
        self::assertSame(3, $this->admissions, 'One admission per candidate; the changed subscriber is skipped.');
        self::assertSame(2, (int) $this->db->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE confirm_mailed_at IS NOT NULL'));
        $changed = $this->db->fetchAssociative(
            'SELECT status, confirm_mailed_at FROM newsletter_subscriber WHERE id = ?',
            [$rows[1]],
        );
        self::assertSame(['status' => 'blocked', 'confirm_mailed_at' => null], $changed);
        self::assertSame(0, $send(), 'An already mailed subscriber is never planned again.');
        $this->assertAdmissionFree();

        // A competing producer can fill the room after selection, before the next subscriber is locked.
        foreach ($rows as $id) {
            $this->db->update('newsletter_subscriber', ['status' => 'pending', 'confirm_mailed_at' => null], ['id' => $id]);
        }
        $this->clock->advance(self::EXPIRED_QUOTA_SECONDS);
        $this->admissions = 0;
        $this->compete = function (int $item): void {
            if (2 === $item) {
                $this->queueLimit = self::REDUCED_QUEUE_MAX;
            }
        };
        self::assertSame(1, $send(), 'The current queue limit is checked again inside each admission.');
        self::assertSame(2, $this->admissions);
        $this->assertAdmissionFree();
        $this->queueLimit = self::QUEUE_MAX;
    }

    private function campaignChunks(): void
    {
        $this->db->executeStatement("UPDATE newsletter_subscriber SET status = 'confirmed'");
        $this->em->clear();
        $first = $this->scheduled('First');
        $this->clock->advance(self::FIXTURE_SPACING_SECONDS);
        $second = $this->scheduled('Second');
        $this->admissions = 0;
        $this->compete = function (int $item) use ($first, $second): void {
            if (1 === $item) {
                // A competing planner advanced the cursor after active() populated the identity map.
                $cursor = $this->db->fetchOne('SELECT MIN(id) FROM newsletter_subscriber');
                self::assertIsString($cursor);
                $this->db->update('newsletter_campaign', ['cursor_id' => $cursor], ['id' => $first]);
            }

            if (2 === $item) {
                $this->db->update('newsletter_campaign', ['status' => 'paused'], ['id' => $second]);
            }
        };
        $plan = self::getContainer()->get(PlanCampaignSending::class);
        self::assertSame(2, $plan(), 'The fresh cursor skips one subscriber; the fresh pause skips the second campaign.');
        self::assertSame(2, $this->admissions, 'Each campaign chunk releases admission before the next.');
        self::assertSame(2, (int) $this->db->fetchOne('SELECT COUNT(*) FROM newsletter_campaign_recipient'));
        $this->compete = null;
        self::assertSame(0, $plan(), 'A repeated pass creates no duplicate recipients.');
        $this->assertAdmissionFree();
    }

    private function failedRecipients(): void
    {
        $this->db->executeStatement("UPDATE mail_intent SET status = 'failed', failure_reason = 'temporary' WHERE occasion = 'newsletter'");
        $this->em->clear();
        $this->clock->advance(self::EXPIRED_QUOTA_SECONDS);
        $id = $this->db->fetchOne('SELECT id FROM newsletter_campaign WHERE name = ?', ['First']);
        self::assertIsString($id);
        $quota = self::getContainer()->get(NewsletterQuota::class);
        $before = $quota->remaining();
        $this->admissions = 0;
        $this->compete = function (int $item): void {
            if (2 === $item) {
                $this->db->executeStatement("UPDATE mail_intent SET failure_reason = 'suppressed' WHERE status = 'failed'");
            }
        };
        $retry = self::getContainer()->get(CampaignFailures::class);
        self::assertSame(['restarted' => 1, 'skipped' => 1], $retry->retry($id, 'admin'));
        self::assertSame(2, $this->admissions, 'Admission is available to the competitor between retries.');
        self::assertSame($before - 1, $quota->remaining(), 'Only the successful retry is charged.');
        self::assertSame(1, (int) $this->db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND status = 'queued'"));
        $this->compete = null;
        self::assertSame(['restarted' => 0, 'skipped' => 1], $retry->retry($id, 'admin'));
        self::assertSame($before - 1, $quota->remaining(), 'A repeated retry neither queues nor charges twice.');
        $this->assertAdmissionFree();
    }

    private function scheduled(string $name): string
    {
        $c = self::getContainer();
        $id = $c->get(WriteCampaign::class)->create(self::campaignBody($name), 'admin');
        $campaign = $c->get(Campaigns::class)->byId($id);
        self::assertInstanceOf(Campaign::class, $campaign);
        $campaign->schedule($this->clock->now(), $c->get(Subscribers::class)->count(), 'admin', $this->clock->now());
        $c->get(Campaigns::class)->save($campaign);

        return $id;
    }

    private function installAdmissionProbe(): void
    {
        $locks = self::createStub(LockFactory::class);
        $locks->method('createLock')->willReturnCallback(function (
            string $resource,
            ?float $ttl = 300.0,
            bool $autoRelease = true,
        ): SharedLockInterface {
            if (QueueBacklog::ADMISSION_LOCK === $resource) {
                $competitor = $this->contenders->createLock($resource);
                self::assertTrue($competitor->acquire(), 'A separate owner must acquire admission before every item.');
                self::assertFalse($this->db->isTransactionActive(), 'The previous item committed before admission was released.');

                try {
                    ++$this->admissions;
                    ($this->compete)?->__invoke($this->admissions);
                } finally {
                    $competitor->release();
                }
            }

            return $this->contenders->createLock($resource, $ttl, $autoRelease);
        });
        self::getContainer()->set('app.limiter_lock_factory', $locks);
    }

    private function assertAdmissionFree(): void
    {
        $lock = $this->contenders->createLock(QueueBacklog::ADMISSION_LOCK);
        self::assertTrue($lock->acquire(), 'The last item releases admission too.');
        $lock->release();
    }
}
