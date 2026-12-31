<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Newsletter\Application\CampaignRecipientExport;
use App\Core\Newsletter\Application\CampaignRecipientInspection;
use App\Core\Newsletter\Application\CampaignRecipientQuery;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\SubscribeToNewsletter;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FormTokens;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MutableClock;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Erasure and retention of the newsletter tables (R-30-13, R-30-24, GDPR Art. 17). */
#[Group('critical')]
final class NewsletterErasureTest extends KernelTestCase
{
    public function testCampaignDeliveryTotalsSurviveErasureWithoutKeepingTheRecipientIdentity(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $em = $container->get(EntityManagerInterface::class);
        $now = $container->get(Clock::class)->now();
        $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Erasure totals', [], 'editor', $now);
        $campaign->schedule($now, 5, 'editor', $now);
        $campaign->start($now);
        $campaign->finish($now);
        $em->persist($campaign);

        foreach (range(1, 5) as $n) {
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), 'delivery' . $n . '@example.org', 'en', 'v1', $now);
            $subscriber->changeName('Delivery Name Canary ' . $n);
            $id = Uuid::v7()->toRfc4122();
            $ref = CampaignRecipient::refOf($campaign->id, $id);
            $em->persist($subscriber);
            $em->persist(new CampaignRecipient($id, $campaign->id, $subscriber->id, $ref, $now));
            $mail = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'newsletter', $ref, 'visitor', $subscriber->email, [], $now, null, null);
            $mail->claim('fixture', $now, 1);
            $mail->accept($now);
            $em->persist($mail);
        }
        $em->flush();
        $views = $container->get(CampaignViews::class);
        self::assertArrayNotHasKey('erased', $views->counters($campaign));
        $container->get(EraseSubscriber::class)->erase('delivery1@example.org');
        $container->get(EraseSubscriber::class)->erase('delivery1@example.org');
        $em->clear();
        $detail = $views->detailOf($campaign->id);
        self::assertNotNull($detail);
        self::assertSame([5, 5, 1], [$detail['counters']['selected'], $detail['counters']['accepted'], $detail['counters']['erased']]);
        self::assertSame($detail['counters'], $views->page(1, 25)['items'][0]['counters']);
        $page = $container->get(CampaignRecipientInspection::class)->of($campaign, new CampaignRecipientQuery(), ['address' => true, 'subscriber' => true, 'retry' => false, 'module' => true], $detail['counters']);
        self::assertCount(4, array_filter($page['items'], static fn (array $row): bool => isset($row['address'])));
        $csv = $container->get(CampaignRecipientExport::class)->csv($campaign->id, new CampaignRecipientQuery(), 'campaign', 'editor');
        self::assertNotNull($csv);
        self::assertCount(5, explode("\r\n", rtrim($csv, "\r\n")), 'The header and four retained recipients.');
        self::assertStringNotContainsString('delivery1@example.org', $csv);
        self::assertStringNotContainsString('Delivery Name Canary 1', json_encode([$page, $csv, $detail], \JSON_THROW_ON_ERROR));
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE email = ?', ['delivery1@example.org']));
    }

    public function testErasureRemovesSubscriberConsentAndMailMetadataAndKeepsOnlyTheHash(): void
    {
        $this->signUp('gone@example.org');
        $this->signUp('stays@example.org');
        $container = self::getContainer();
        self::assertSame([1, 1, 2], [$this->rows('newsletter_consent', 'gone'), $this->rows('mail_intent', 'gone'), (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber')]);

        $goneId = (string) $this->db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'gone@example.org'");
        $name = 'Erasure Canary 1705 Integration';
        $em = $container->get(EntityManagerInterface::class);
        $subscriber = $em->find(Subscriber::class, $goneId);
        self::assertInstanceOf(Subscriber::class, $subscriber);
        $subscriber->changeName($name);
        $em->flush();
        $container->get(EraseSubscriber::class)->erase('Gone@Example.org');
        $container->get(EraseSubscriber::class)->erase('gone@example.org');

        self::assertSame(['stays@example.org'], $this->db()->fetchFirstColumn('SELECT email FROM newsletter_subscriber'));
        self::assertSame([0, 0], [$this->rows('newsletter_consent', 'gone'), $this->rows('mail_intent', 'gone')], 'The consent records and the address of the mail metadata are gone.');
        self::assertSame([0, 1], [(int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$goneId]), (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent')], 'No consent record of the erased person remains; only the other subscriber has one.');
        self::assertSame(1, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE address LIKE 'stays%'"));
        $hash = $container->get(NewsletterTokens::class)->addressHash('gone@example.org');
        self::assertSame([$hash], $this->db()->fetchFirstColumn('SELECT address_hash FROM newsletter_erasure'), 'Idempotent: one hash, nothing else of the person.');
        self::assertTrue($container->get(NewsletterErasures::class)->has($hash));
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email = 'gone@example.org'"));
        self::assertSame([['recipient_name' => null, 'payload' => null]], $this->db()->fetchAllAssociative('SELECT recipient_name, payload FROM mail_intent WHERE record_id = ?', [Subscriber::recordId($goneId, 1)]));
        $retained = [$this->db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber'), $this->db()->fetchAllAssociative('SELECT * FROM mail_intent'), $this->db()->fetchAllAssociative('SELECT * FROM newsletter_erasure'), $this->db()->fetchAllAssociative('SELECT * FROM newsletter_consent')];
        self::assertStringNotContainsString($name, json_encode($retained, \JSON_THROW_ON_ERROR));
        $ledger = file_get_contents($container->get(NewsletterErasureLedger::class)->livePath());
        self::assertNotFalse($ledger);
        self::assertStringContainsString($goneId, $ledger);
        self::assertStringNotContainsString($name, $ledger);
    }

    public function testUnconfirmedSignUpsMoveToTrashAfterFourteenDaysAndNothingElse(): void
    {
        $clock = new MutableClock();
        self::bootKernel();
        self::getContainer()->set(Clock::class, $clock);
        $this->signUp('old@example.org');
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET status = 'confirmed' WHERE email = 'old@example.org'");
        $this->db()->executeStatement("INSERT INTO newsletter_subscriber (id, email, locale, text_version, status, mails_sent, created_at, confirm_mailed_at) VALUES ('01900000-0000-7000-8000-000000000001', 'pending@example.org', 'en', 'v', 'pending', 1, '2031-03-04 10:00:00', '2031-03-04 10:00:00')");
        $name = 'Expiry Canary 1705 Integration';
        $this->db()->executeStatement('UPDATE newsletter_subscriber SET name = ? WHERE email = ?', [$name, 'pending@example.org']);

        $clock->advance(14 * 86400 - 1);
        self::assertSame(0, self::getContainer()->get(EraseSubscriber::class)->trashPending());
        self::assertSame($name, $this->db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE email = ?', ['pending@example.org']));
        $clock->advance(2);
        self::assertSame(1, self::getContainer()->get(EraseSubscriber::class)->trashPending());
        self::assertSame(['confirmed', 'trash'], $this->db()->fetchFirstColumn('SELECT status FROM newsletter_subscriber ORDER BY email'), 'A confirmed subscriber is never moved by retention.');
        self::assertSame($name, $this->db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE email = ?', ['pending@example.org']));
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_erasure'), 'A purged sign-up leaves no hash.');
    }

    public function testTheScheduledTrashAndRestoreReplayWorkWhileNewsletterIsOff(): void
    {
        $this->signUp('purge-off@example.org');
        $this->signUp('restored@example.org');
        $container = self::getContainer();
        $container->get(\App\Core\Shared\Application\ModuleStates::class)->save('newsletter', false);
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET created_at = '2000-01-01', confirm_mailed_at = '2000-01-01' WHERE email = 'purge-off@example.org'");
        $container->get(\App\Core\Newsletter\Infrastructure\Scheduler\TrashPendingSubscribersTask::class)();
        self::assertSame(['trash', 'pending'], $this->db()->fetchFirstColumn('SELECT status FROM newsletter_subscriber ORDER BY email'));
        self::assertSame(1, $this->rows('mail_intent', 'purge-off'));
        self::assertSame(0, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_erasure'));
        $id = (string) $this->db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'restored@example.org'");
        $ledger = $container->get(NewsletterErasureLedger::class);
        $ledger->record($id, $container->get(Clock::class)->now());
        $output = new \Symfony\Component\Console\Output\BufferedOutput();
        $command = $container->get(\App\Core\Newsletter\Presentation\Console\ReplayNewsletterErasuresCommand::class);
        self::assertSame(0, $command($output, $ledger->livePath()));
        self::assertStringContainsString('1 subscribers erased again', $output->fetch());
        self::assertSame(['trash'], $this->db()->fetchFirstColumn('SELECT status FROM newsletter_subscriber'));
        self::assertSame(1, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        self::assertSame(0, $this->rows('mail_intent', 'restored'));
        self::assertSame([$container->get(NewsletterTokens::class)->addressHash('restored@example.org')], $this->db()->fetchFirstColumn('SELECT address_hash FROM newsletter_erasure'));
        self::assertSame(1, $command($output, __FILE__ . '.missing'), 'A missing ledger fails closed even while off.');
    }

    private function signUp(string $address): void
    {
        if (!self::$booted) {
            self::bootKernel();
        }
        $container = self::getContainer();
        $container->get(SettingsSeeder::class)->seed();
        $now = $container->get(Clock::class)->now()->getTimestamp();
        $tokens = $container->get(FormTokens::class);
        $token = $tokens->issue(FormTokens::NEWSLETTER);
        $token = new \App\Core\Shared\Application\FormToken($now - 60, $now - 60, $token->nonce, hash_hmac('sha256', 'newsletter|' . ($now - 60) . '|' . ($now - 60) . '|' . $token->nonce, (string) $container->getParameter('kernel.secret')));
        ($container->get(SubscribeToNewsletter::class))(new Submission(FormTokens::NEWSLETTER, '203.0.113.7', $address, '', $token, ['consentText' => 'I agree.'], true, 'en'));
    }

    private function rows(string $table, string $needle): int
    {
        return (int) match ($table) {
            'newsletter_consent' => $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent c JOIN newsletter_subscriber s ON s.id = c.subscriber_id WHERE s.email LIKE ?', [$needle . '%']),
            default              => $this->db()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE address LIKE ?', [$needle . '%']),
        };
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
