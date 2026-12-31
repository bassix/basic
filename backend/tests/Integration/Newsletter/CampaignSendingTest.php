<?php

declare(strict_types=1);

namespace App\Tests\Integration\Newsletter;

use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoSet;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailOutbox;
use App\Core\Mail\Application\MailSendingGate;
use App\Core\Mail\Application\MailSuppressionLookup;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignFailures;
use App\Core\Newsletter\Application\CampaignMailContent;
use App\Core\Newsletter\Application\CampaignRate;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\ConfirmSubscription;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\ManageLists;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterQuota;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\PlanCampaignSending;
use App\Core\Newsletter\Application\PreferenceCentre;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Newsletter\Application\RunCampaign;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Application\UnsubscribeSubscriber;
use App\Core\Newsletter\Application\WriteCampaign;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignStatus;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineCampaignAudience;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrandReader;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CampaignFixtures;
use App\Tests\Support\MailLogoAssertions;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Logging\Middleware;
use Doctrine\ORM\EntityManager;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Mime\Email;
use Symfony\Component\Uid\Uuid;

/**
 * AK-30-12 to AK-30-14 (R-30-34, R-30-35): the sending job, the worker and the consent at send time. One test follows a campaign
 * through a pause and a resume with people who unsubscribe, are erased or blocked on the way and proves that every
 * subscriber receives exactly one mail in their own language; the others cover the rate, the safety stop and the aggregated outbox row.
 */
#[Group('critical')]
final class CampaignSendingTest extends KernelTestCase
{
    use MailLogoAssertions;

    use CampaignFixtures;

    private ?MutableClock $time = null;

    /** @var list<Email> */
    private array $accepted = [];

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->set(Clock::class, $this->clock());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        MailWorker::settings(self::getContainer(), 5000);
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'bounce@example.com', 'password' => null], $this->clock()->now(), 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        self::getContainer()->get(MailAccounts::class)->save($account);
    }

    /** @return iterable<string, array{int}> */
    public static function clockCorrections(): iterable
    {
        yield 'unchanged' => [0];

        yield 'source clock moved back' => [-3600];
    }

    #[DataProvider('clockCorrections')]
    public function testRecoveredWithdrawalStopsEvenMailQueuedInTheBackup(int $correction): void
    {
        $container = self::getContainer();
        $path = $container->get(NewsletterErasureLedger::class)->livePath();
        @unlink($path);
        @unlink($container->get(NewsletterErasureLedger::class)->withdrawalPath());
        $id = self::subscriber('withdrawal@example.org', status: 'pending');
        $subscribers = $container->get(Subscribers::class);
        $subscriber = $subscribers->byId($id);
        self::assertInstanceOf(Subscriber::class, $subscriber);
        $confirmation = $container->get(NewsletterTokens::class)->issueConfirmation();
        $subscriber->requestConsent($confirmation['hash'], 'en', 'text-v1', $this->clock()->now());
        $subscribers->save($subscriber);
        $container->get(ConfirmSubscription::class)('127.0.0.1', $confirmation['raw']);
        self::subscriber('stays@example.org');
        $this->scheduled(self::campaignBody());
        self::assertSame(2, $this->plan(600)());
        $this->db()->createSavepoint('queued_campaign');
        $this->clock()->advance($correction);
        $container->get(UnsubscribeSubscriber::class)($container->get(NewsletterTokens::class)->unsubscribeToken($id));
        $this->clock()->advance(-$correction);
        $this->db()->rollbackSavepoint('queued_campaign');
        $this->db()->releaseSavepoint('queued_campaign');
        $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $container->get(ReplayNewsletterErasures::class)($path);

        self::assertSame(['stays@example.org'], array_map(static fn (Email $mail): string => $mail->getTo()[0]->getAddress(), $this->deliver()));
        self::assertSame(['stays@example.org'], array_column($container->get(CampaignAudience::class)->after('', 10, new CampaignTarget()), 'email'));
    }

    public function testRecoveryHoldsQueuedAndScheduledMailIndependentlyOfBounces(): void
    {
        $c = self::getContainer();
        self::subscriber('held@example.org');
        $this->scheduled(self::campaignBody());
        self::assertSame(1, $this->plan(600)());
        $this->scheduled(self::campaignBody());
        $draft = $c->get(WriteCampaign::class)->create(self::campaignBody(), 'admin');
        $holds = $c->get(\App\Core\Newsletter\Application\NewsletterHolds::class);
        $holds->setRecoveryHold(true, $this->clock()->now());
        $holds->hold($this->clock()->now());
        $holds->resume($this->clock()->now());
        self::assertTrue($holds->recoveryHeld());
        self::assertSame(0, $this->plan(600)());
        self::assertSame([], $this->deliver());

        foreach ([
            fn () => $c->get(RunCampaign::class)->schedule($draft, $this->clock()->now(), 1, 'admin'),
            fn () => $c->get(\App\Core\Newsletter\Application\TestCampaign::class)->send($draft, 'en', ['operator@example.org'], 'admin'),
        ] as $action) {
            try {
                $action();
                self::fail('Campaign actions must respect recovery.');
            } catch (Rejected $error) {
                self::assertSame('newsletter_recovery', $error->violations[0]['code']);
            }
        }
        $holds->setRecoveryHold(false, $this->clock()->now());
        self::assertSame(1, $this->plan(600)());
    }

    public function testInternalCampaignTestMailThroughTheRealHandlerOnHttp(): void
    {
        $c = self::getContainer();
        $c->set(\App\Core\Mail\Application\MailTestRecipientCatalog::class, new \App\Tests\Support\FixedMailRecipients(['operator@example.org']));
        $c->set(NewsletterTokens::class, new NewsletterTokens('campaign-test-secret-0123456789', 'http://localhost:10242', $this->clock(), 90));
        $campaign = $c->get(WriteCampaign::class)->create(self::campaignBody(), 'admin');
        self::assertSame(1, $c->get(\App\Core\Newsletter\Application\TestCampaign::class)->send($campaign, 'en', ['operator@example.org'], 'admin'));
        $mail = $this->deliver();
        self::assertCount(1, $mail);
        self::assertSame('[Test] Autumn news', $mail[0]->getSubject());
        self::assertStringContainsString('http://localhost:10242/newsletter/unsubscribe/test', (string) $mail[0]->getHtmlBody());
        self::assertNull($mail[0]->getHeaders()->get('List-Unsubscribe'));
        self::assertSame(['accepted' => 1], $this->statusCounts());

        // Subscriber deliveries still require HTTPS. The rejection logs its class, never the exception text.
        $logs = new TestHandler();
        $message = MailWorker::queue($c, address: 'private-log-canary@example.org', role: 'visitor', fields: ['markdown' => 'Hello', 'subject' => 'Test', 'unsubscribeUrl' => 'http://localhost/newsletter/unsubscribe/test'], occasion: 'newsletter');

        try {
            MailWorker::handler($c, new RecordingTransport([RecordingTransport::ACCEPT]), loggerOverride: new Logger('test', [$logs]))($message);
            self::fail('Subscriber mail with an HTTP unsubscribe link must be rejected.');
        } catch (\Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException $error) {
            // The cause goes along as text without the address, not as an exception that Messenger would store whole (#2827).
            self::assertStringContainsString(\InvalidArgumentException::class . ': ', $error->getMessage());
            self::assertStringNotContainsString('private-log-canary', $error->getMessage());
            self::assertNull($error->getPrevious());
        }
        $rejections = array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'payload_invalid' === ($record->context['reason'] ?? null)));
        self::assertCount(1, $rejections);
        self::assertSame(\InvalidArgumentException::class, $rejections[0]->context['exception_class']);
        self::assertStringNotContainsString('private-log-canary', json_encode($rejections[0]->toArray(), \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('needs an https', json_encode($rejections[0]->toArray(), \JSON_THROW_ON_ERROR));
    }

    /** @return iterable<string, array{string, bool}> */
    public static function deliveryLanguages(): iterable
    {
        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            yield $locale => [$locale, false];
        }

        yield 'default language fallback' => ['de', true];
    }

    #[DataProvider('deliveryLanguages')]
    public function testStoredNamesTravelThroughTheQueueToBothMailParts(string $locale, bool $fallback): void
    {
        $names = ['ada@example.org' => 'Ada Lovelace', 'unnamed@example.org' => null, 'grace@example.org' => 'Grace Hopper'];
        $ids = [];

        foreach ($names as $address => $name) {
            $ids[$address] = self::subscriber($address, $locale, name: $name);
        }
        $content = [];

        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $language) {
            if ($fallback && 'de' === $language) {
                continue;
            }
            $salutation = $language . ' Hallo {{name}}, Hallo {{name|zusammen}},';
            $content[$language] = ['subject' => $salutation, 'preheader' => '', 'body' => $salutation . "\n\n[Unsubscribe]({{unsubscribeUrl}}) [Preferences]({{preferencesUrl}})"];
        }
        $this->scheduled(['name' => 'Personal delivery', 'content' => $content]);
        self::assertSame(3, $this->plan(6000)());

        foreach ($this->db()->fetchAllAssociative('SELECT address, payload FROM mail_intent') as $row) {
            $payload = json_decode((string) $row['payload'], true, 512, \JSON_THROW_ON_ERROR);
            $request = NotificationRequest::fromArray($payload['request']);
            self::assertSame($names[$request->address] ?? '', $request->fields['name']);
            self::assertSame($fallback ? 'en' : $locale, $request->locale);
        }
        // A queued delivery uses its selected name, even if the subscriber changes it before the worker runs.
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET name = 'Changed after selection'");
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $mails = $this->deliver();
        self::assertCount(3, $mails);

        foreach ($mails as $mail) {
            $address = $mail->getTo()[0]->getAddress();
            $name = $names[$address];
            $salutation = ($fallback ? 'en' : $locale) . ' Hallo' . (null === $name ? '' : ' ' . $name) . ', Hallo ' . ($name ?? 'zusammen') . ',';
            self::assertSame($salutation, $mail->getSubject());
            self::assertStringContainsString($salutation, (string) $mail->getHtmlBody());
            self::assertStringContainsString($salutation, (string) $mail->getTextBody());

            foreach ($ids as $otherAddress => $subscriberId) {
                $unsubscribe = $this->tokens()->unsubscribeUrl($subscriberId);
                $preferences = $this->tokens()->preferencesUrl($subscriberId, $locale);

                foreach ([(string) $mail->getHtmlBody(), (string) $mail->getTextBody()] as $part) {
                    if ($otherAddress === $address) {
                        self::assertStringContainsString($unsubscribe, $part);
                        self::assertStringContainsString($preferences, $part);
                    } else {
                        self::assertStringNotContainsString($unsubscribe, $part);
                        self::assertStringNotContainsString($preferences, $part);
                    }
                }
            }
        }
    }

    public function testOneThousandNamesAreReadWithCursorPagesAndCarriedIntoRendering(): void
    {
        $c = self::getContainer();
        $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
        $expected = [];

        foreach (range(1, 1000) as $number) {
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), 'batch-' . $number . '@example.org', 'en', 'v1', $this->clock()->now());
            $subscriber->adoptConsent($this->clock()->now()->modify('-1 day'));
            $subscriber->changeName('Reader ' . $number);
            $em->persist($subscriber);
            $expected[$subscriber->id] = $subscriber->name();
        }
        $em->flush();
        $em->clear();
        $id = $this->scheduled(['name' => 'Batch names', 'content' => ['en' => ['subject' => 'Hello {{name}}', 'preheader' => '', 'body' => 'Hello {{name}}']]]);
        $queries = new TestHandler();
        $base = $em->getConnection();
        $db = new Connection($base->getParams(), new Middleware(new Logger('audience-queries', [$queries]))->wrap($base->getDriver()));
        $real = new DoctrineCampaignAudience(new EntityManager($db, $em->getConfiguration()));
        $audience = self::createMock(CampaignAudience::class);
        $pages = 0;
        $seen = [];
        // The real rate is capped at 4,990/hour: ceil(4,990/60), not CHUNK, decides the page size here.
        $allowance = min(PlanCampaignSending::CHUNK, (int) ceil(4990 / 60));
        $audience->expects(self::exactly((int) ceil(1000 / $allowance) + 1))->method('after')->willReturnCallback(function (string $cursor, int $limit, CampaignTarget $target) use ($real, $expected, $allowance, &$pages, &$seen): array {
            ++$pages;
            self::assertSame($allowance, $limit);
            $batch = $real->after($cursor, $limit, $target);
            self::assertLessThanOrEqual(PlanCampaignSending::CHUNK, \count($batch));

            foreach ($batch as $row) {
                self::assertArrayNotHasKey($row['id'], $seen);
                self::assertSame($expected[$row['id']], $row['name']);
                $seen[$row['id']] = $row['name'];
            }

            return $batch;
        });
        $mails = self::createMock(MailDispatcher::class);
        $content = $c->get(CampaignMailContent::class);
        $requests = [];
        $mails->expects(self::exactly(1000))->method('dispatch')->willReturnCallback(static function (NotificationRequest $request) use (&$requests): string {
            $requests[] = NotificationRequest::fromArray(json_decode(json_encode($request->toArray(), \JSON_THROW_ON_ERROR), true, 512, \JSON_THROW_ON_ERROR));

            return $request->recordId;
        });
        $plan = $this->plan(6000, $audience, $mails);
        $queued = 0;

        for ($run = 0; $run <= (int) ceil(1000 / $allowance); ++$run) {
            $queued += $plan();

            foreach ($requests as $request) {
                $rendered = $content->resolve($request);
                $greeting = 'Hello ' . $request->fields['name'];
                self::assertSame($greeting, $rendered['subject']);
                self::assertSame($greeting, $rendered['text']);
                self::assertStringContainsString($greeting, $rendered['html']);
            }
            $requests = [];
            $this->clock()->advance(60);
        }
        self::assertSame(1000, $queued);
        self::assertSame($expected, $seen);
        self::assertSame(13, $pages, 'Name batch reads scale with cursor pages, not recipients; consent/existence reads are separate.');
        $reads = array_filter($queries->getRecords(), static fn (\Monolog\LogRecord $record): bool => isset($record->context['sql']));
        self::assertCount($pages, $reads, 'Each real audience page reads names in its single projection query.');
        self::assertSame(1000, $c->get(CampaignRecipients::class)->countOf($id));
        $db->close();
    }

    public function testDemoConsentIsExcludedFromEveryAudienceCountSelectionRetryAndDelivery(): void
    {
        $c = self::getContainer();
        $now = $this->clock()->now();
        $real = self::subscriber('real@example.org');
        $lateGuard = self::subscriber('late-guard@example.org');
        $lateRetry = self::subscriber('late-retry@example.org');
        // A deliverable-looking address proves that the consent source, rather than the address suffix, decides.
        $demo = self::subscriber('demo@example.org', 'fr');
        $consents = $c->get(ConsentRecords::class);
        $markDemo = static fn (string $id) => $consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::IMPORTED, 'v1', 'en', ConsentRecord::SOURCE_DEMO, $now->modify('-1 day')));
        $markDemo($demo);

        foreach ([$real, $lateGuard, $lateRetry, $demo] as $id) {
            $consents->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $id, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::CONFIRMED, 'v1', 'en', ConsentRecord::SOURCE_FORM, $now));
        }
        $manage = $c->get(ManageLists::class);
        $list = $manage->saveList(null, ['key' => 'mixed', 'names' => ['en' => 'Mixed audience']], 'admin')['id'];

        foreach ([$real, $lateGuard, $lateRetry, $demo] as $id) {
            $c->get(NewsletterLists::class)->replace($id, [$list], $now);
        }
        $segment = $manage->saveSegment(null, ['name' => 'Mixed segment', 'criteria' => ['list' => $list, 'source' => 'form']], 'admin');
        // Overview counts include every confirmed member; campaign audiences below still exclude demo consent.
        self::assertSame(4, $segment['confirmed']);
        $overview = $manage->overview();
        self::assertSame([4, 4], [$overview['lists'][0]['members'], $overview['lists'][0]['confirmed']]);
        self::assertSame(4, $overview['segments'][0]['confirmed']);

        $audience = $c->get(CampaignAudience::class);

        foreach ([new CampaignTarget(), new CampaignTarget([$list]), new CampaignTarget([], ['list' => $list]), new CampaignTarget([$list], $segment['criteria'])] as $target) {
            self::assertSame(['en' => 3], $audience->perLocale($target));
            self::assertEqualsCanonicalizing([$real, $lateGuard, $lateRetry], array_column($audience->after('', 20, $target), 'id'));
        }
        self::assertSame([], $audience->perLocale(new CampaignTarget([], ['source' => 'demo'])));
        self::assertFalse($audience->isConfirmed($demo));
        self::assertTrue($audience->isConfirmed($real));

        $campaign = $this->scheduled(self::campaignBody() + ['target' => ['lists' => [$list], 'segmentId' => $segment['id']]]);
        $view = $c->get(RunCampaign::class)->audience($campaign);
        self::assertSame([3, 0, ['en' => 3]], [$view['recipients'], $view['fallback'], $view['languages']]);
        self::assertSame((int) ceil(180 / $view['perHour']), $view['estimatedMinutes']);
        self::assertSame(3, $this->plan(600)());
        self::assertEqualsCanonicalizing(['real@example.org', 'late-guard@example.org', 'late-retry@example.org'], $this->selectedAddresses());

        // Mark already selected subscribers as demo: both the retry and the final worker check must read fresh consent.
        $markDemo($lateGuard);
        $markDemo($lateRetry);
        $this->db()->executeStatement("UPDATE mail_intent SET status = 'failed', attempts = 3, failure_reason = 'smtp 421 try later' WHERE address = 'late-retry@example.org'");
        self::assertSame(['restarted' => 0, 'skipped' => 1], $c->get(CampaignFailures::class)->retry($campaign, 'admin'));
        $this->deliver();
        self::assertSame(['real@example.org'], array_map(static fn (Email $mail): string => $mail->getTo()[0]->getAddress(), $this->accepted));
        self::assertSame(['accepted' => 1, 'cancelled' => 1, 'failed' => 1], $this->statusCounts());
    }

    #[DataProvider('demoCampaignStates')]
    public function testOverwriteResetsAnOperatorRunDemoCampaignWithoutSendingAgain(string $state): void
    {
        $c = self::getContainer();
        $set = DemoSet::read($c->getParameter('kernel.project_dir') . '/../fixtures/demo', 'web-agency');
        $activity = $c->get(DemoActivity::class);
        $activity->load($set);
        self::subscriber('operator-reader@example.org');
        $id = $set->uuid('campaign', 'draft');
        $campaign = $this->campaign($id);
        $campaign->markTested($this->clock()->now());
        $c->get(Campaigns::class)->save($campaign);
        $c->get(RunCampaign::class)->schedule($id, $this->clock()->now(), 1, 'admin-1');

        if ('scheduled' !== $state) {
            self::assertSame(1, $this->plan(600)());
        }

        if ('sent' === $state) {
            self::assertCount(1, $this->deliver());
            self::assertSame(0, $this->plan(600)());
        }
        self::assertSame($state, $this->campaign($id)->status()->value);
        $prefix = \App\Core\Newsletter\Domain\CampaignRecipient::prefix($id) . 'r%';
        $messages = $this->db()->fetchFirstColumn("SELECT id FROM mail_intent WHERE occasion = 'newsletter' AND record_id LIKE ?", [$prefix]);

        // This is the activity replacement performed by SetDemo --overwrite; real delivery records survive.
        $activity->remove($set);
        $activity->load($set);
        self::assertSame(CampaignStatus::Draft, $this->campaign($id)->status());
        self::assertSame(0, $this->plan(600)(), 'The scheduler cannot pick up the reset draft.');
        self::assertCount(\count($messages), $this->db()->fetchFirstColumn("SELECT id FROM mail_intent WHERE occasion = 'newsletter' AND record_id LIKE ?", [$prefix]));

        // A stale queued message is refused; replaying an already accepted message cannot send it again.
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        $handler = MailWorker::handler($c, $server, 'worker-after-overwrite', $this->clock());

        foreach ($messages as $message) {
            $handler(new SendMailIntent((string) $message));
        }
        self::assertSame([], $server->accepted);
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')"));
        self::assertSame('sent' === $state ? 1 : 0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND record_id LIKE ? AND status = 'accepted'", [$prefix]));
    }

    /** @return iterable<string, array{string}> */
    public static function demoCampaignStates(): iterable
    {
        foreach (['scheduled', 'sending', 'sent'] as $state) {
            yield $state => [$state];
        }
    }

    public function testEverySubscriberGetsOneMailInTheirLanguageAcrossAPauseAndNoOneWhoLeftMeanwhile(): void
    {
        $ids = [];

        foreach (range(1, 8) as $i) {
            $ids["en$i@example.org"] = self::subscriber("en$i@example.org", 'en');
        }

        foreach (range(1, 4) as $i) {
            $ids["de$i@example.org"] = self::subscriber("de$i@example.org", 'de');
        }
        $ids['fr@example.org'] = self::subscriber('fr@example.org', 'fr');
        $ids['blocked@example.org'] = self::subscriber('blocked@example.org', 'en');
        self::subscriber('pending@example.org', status: 'pending');
        self::subscriber('left@example.org', status: 'unsubscribed');
        $this->suppress('blocked@example.org');
        $campaign = $this->scheduled(self::campaignBody(unsubscribeInBody: false)); // the visible link must come from the layout, not from the body
        $plan = $this->plan(600);

        // The rate: one run of the minute takes its share of 600 an hour (10), never a chunk of 200.
        self::assertSame(10, $plan());
        self::assertSame(CampaignStatus::Sending, $this->campaign($campaign)->status());
        $selected = $this->selectedAddresses();
        self::assertCount(10, $selected);

        // Between the selection and the delivery one person unsubscribes and one is erased; the administrator pauses.
        [$unsubscribes, $erased] = $selected;
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET status = 'unsubscribed' WHERE email = ?", [$unsubscribes]);
        self::getContainer()->get(Transaction::class)->runWriting(fn () => self::getContainer()->get(EraseSubscriber::class)->erase($erased));
        self::getContainer()->get(RunCampaign::class)->pause($campaign, 'admin-1');
        self::assertSame([], $this->deliver(), 'A paused campaign sends nothing; its queued mail waits.');
        self::assertSame(0, $plan(), 'A paused campaign selects nobody.');

        // Rewinding the cursor repeats nothing: the unique record of a subscriber and a campaign is the idempotency.
        self::getContainer()->get(Transaction::class)->runWriting(function () use ($campaign): void {
            $this->db()->executeStatement("UPDATE newsletter_campaign SET cursor_id = '' WHERE id = ?", [$campaign]);
            self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        });
        self::getContainer()->get(RunCampaign::class)->resume($campaign, 'admin-1');
        self::assertSame(2, $plan(), 'The rewound cursor selects nobody twice: the eight that exist are skipped, only the two not yet selected are new.');

        for ($round = 0; $round < 6; ++$round) {
            $this->deliver();
            $this->clock()->advance(60);
            $plan();
        }
        $this->deliver();
        $this->deliver();

        $addresses = array_map(static fn (Email $mail): string => $mail->getTo()[0]->getAddress(), $this->accepted);
        $expected = array_values(array_diff(array_keys($ids), ['blocked@example.org', $unsubscribes, $erased]));
        sort($expected);
        sort($addresses);
        self::assertSame($expected, $addresses, 'Each confirmed subscriber got exactly one mail; nobody else did.');
        self::assertSame(CampaignStatus::Sent, $this->campaign($campaign)->status());

        $byAddress = [];

        foreach ($this->accepted as $mail) {
            $byAddress[$mail->getTo()[0]->getAddress()] = $mail;
        }
        $german = array_values(array_filter($addresses, static fn (string $address): bool => str_starts_with($address, 'de')));
        $english = array_values(array_filter($addresses, static fn (string $address): bool => str_starts_with($address, 'en')));
        self::assertNotEmpty($german);
        self::assertSame('Herbstnachrichten', $byAddress[$german[0]]->getSubject());
        self::assertSame('Autumn news', $byAddress[$english[0]]->getSubject());
        self::assertSame('Autumn news', $byAddress['fr@example.org']->getSubject(), 'A language without a version falls back to the default language.');
        $links = [];

        foreach ($byAddress as $address => $mail) {
            $header = $mail->getHeaders()->getHeaderBody('List-Unsubscribe');
            self::assertIsString($header);
            self::assertStringContainsString($this->tokens()->unsubscribeUrl($ids[$address]), $header, 'Every mail carries its own recipient\'s link.');
            self::assertStringContainsString($this->tokens()->unsubscribeUrl($ids[$address]), (string) $mail->getHtmlBody());
            self::assertStringContainsString($this->tokens()->unsubscribeUrl($ids[$address]), (string) $mail->getTextBody());
            self::assertSame('List-Unsubscribe=One-Click', $mail->getHeaders()->getHeaderBody('List-Unsubscribe-Post'));
            $links[] = $header;
        }
        self::assertCount(\count($links), array_unique($links));
        self::assertMailLogo((string) $byAddress[$english[0]]->getHtmlBody());
        self::assertNoLayoutHeading((string) $byAddress[$english[0]]->getHtmlBody());

        $view = $this->counters($campaign);
        $want = ['selected' => 12, 'accepted' => 11, 'skipped' => 2, 'suppressed' => 1, 'failed' => 0, 'queued' => 0, 'erased' => 1];
        $got = array_intersect_key($view, $want);
        ksort($want);
        ksort($got);
        self::assertSame($want, $got);
        self::assertSame(0, $this->plan(600)(), 'A sent campaign selects nobody again.');
    }

    public function testTheHourlyRateCapsWhatTheJobSelectsAndAFullQueueWaits(): void
    {
        foreach (range(1, 12) as $i) {
            self::subscriber("p$i@example.org");
        }
        $campaign = $this->scheduled(self::campaignBody());
        $slow = $this->plan(6);
        $queued = 0;

        foreach (range(1, 20) as $minute) {
            $queued += $slow();
            $this->clock()->advance(60);
        }
        self::assertSame(6, $queued, 'At 6 an hour no more than 6 are selected within the hour.');
        $this->clock()->advance(3600);
        self::assertGreaterThan(0, $slow(), 'The next hour continues.');
        self::assertSame(7, self::getContainer()->get(CampaignRecipients::class)->countOf($campaign));
    }

    /** Issue 1795: nobody left to select means sent, even while the last recipients used up the hour's quota. */
    public function testACampaignIsSentWhenItsLastRecipientsUsedUpTheHourlyQuota(): void
    {
        foreach (range(1, 3) as $i) {
            self::subscriber("q$i@example.org");
        }
        $campaign = $this->scheduled(self::campaignBody());
        $plan = $this->plan(3);

        foreach (range(1, 5) as $minute) {
            $plan();
            $this->clock()->advance(60);
        }
        self::assertSame(3, self::getContainer()->get(CampaignRecipients::class)->countOf($campaign));
        self::assertSame(CampaignStatus::Sent, $this->campaign($campaign)->status());
    }

    public function testASafetyStopPausesTheCampaignAndResumingNeedsItToBeLifted(): void
    {
        self::subscriber('a@example.org');
        $campaign = $this->scheduled(self::campaignBody());
        $holds = self::getContainer()->get(BulkMailHolds::class);
        $holds->hold($this->clock()->now());

        self::assertSame(0, $this->plan(600)());
        $paused = $this->campaign($campaign);
        self::assertSame([CampaignStatus::Paused, MailSendingGate::HELD], [$paused->status(), $paused->pausedReason()]);

        try {
            self::getContainer()->get(RunCampaign::class)->resume($campaign, 'admin-1');
            self::fail('A held newsletter must not resume.');
        } catch (Rejected $refused) {
            self::assertSame('newsletter_held', $refused->violations[0]['code']);
        }
        $holds->resume($this->clock()->now());
        self::getContainer()->get(RunCampaign::class)->resume($campaign, 'admin-1');
        self::assertSame(1, $this->plan(600)());
    }

    public function testAnErasedAddressOfACancelledCampaignAndTheOutboxRow(): void
    {
        foreach (['a@example.org', 'b@example.org', 'c@example.org'] as $email) {
            self::subscriber($email);
        }
        $campaign = $this->scheduled(self::campaignBody());
        self::assertSame(3, $this->plan(600)());
        self::assertSame(2, \count($this->deliver(2)));
        self::getContainer()->get(RunCampaign::class)->cancel($campaign, 'admin-1');
        self::assertCount(0, $this->deliver(), 'A cancelled campaign sends nothing more.');

        // AK-30-14: three recipient mails, one outbox row of the kind `newsletter` with the counters, and no per-recipient row.
        $outbox = self::getContainer()->get(MailOutbox::class)->list(['page' => 1, 'limit' => 25, 'kind' => null, 'sending' => null, 'filing' => null, 'from' => null, 'to' => null, 'q' => null], 'admin');
        $rows = array_values(array_filter($outbox['items'], static fn (array $row): bool => 'newsletter' === $row['kind']));
        self::assertCount(1, $rows);
        self::assertSame(['cancelled', $campaign, 'Autumn news'], [$rows[0]['sending'], $rows[0]['id'], $rows[0]['subject']]);
        self::assertSame(['selected' => 3, 'accepted' => 2, 'skipped' => 1], array_intersect_key($rows[0]['aggregate'], array_flip(['selected', 'accepted', 'skipped'])));
        self::assertSame(3, $rows[0]['recipientCount']);
        self::assertArrayNotHasKey('recipient', $rows[0]);
        self::assertSame(1, $outbox['total'], 'Only the aggregated campaign row is listed, never the three recipient mails.');
        $only = self::getContainer()->get(MailOutbox::class)->list(['page' => 1, 'limit' => 25, 'kind' => 'newsletter', 'sending' => null, 'filing' => null, 'from' => null, 'to' => null, 'q' => null], 'admin');
        self::assertCount(1, $only['items']);
        $contact = self::getContainer()->get(MailOutbox::class)->list(['page' => 1, 'limit' => 25, 'kind' => null, 'sending' => null, 'filing' => null, 'from' => null, 'to' => null, 'q' => null], 'mail.status.read.service');
        self::assertSame([], array_filter($contact['items'], static fn (array $row): bool => 'newsletter' === $row['kind']), 'Staff without the outbox of the administrator never see campaigns.');
    }

    /** Review blocker B1 and N2: one hourly rate for all campaigns, and a reserve of the site limit stays free for other mail. */
    public function testCampaignsNeverStarveOtherMailAtTheDefaultSiteLimitOfTwentyFive(): void
    {
        MailWorker::settings(self::getContainer(), 25);

        foreach (range(1, 60) as $i) {
            self::subscriber("w$i@example.org");
        }
        $this->scheduled(self::campaignBody('First'));
        $this->scheduled(self::campaignBody('Second'));
        $plan = $this->plan(600);
        $notice = null;

        for ($minute = 1; $minute <= 30; ++$minute) {
            $plan();
            $this->deliver();

            if (5 === $minute) {
                $notice = MailWorker::queue(self::getContainer(), 'office@example.com');
                $server = new RecordingTransport([RecordingTransport::ACCEPT], self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
                MailWorker::handler(self::getContainer(), $server, 'worker-a', $this->clock())($notice);
            }
            $this->clock()->advance(60);
        }
        self::assertNotNull($notice);
        self::assertSame(\App\Core\Mail\Domain\MailIntentStatus::Accepted, MailWorker::intent(self::getContainer(), $notice)->status(), 'A notice queued after the campaigns started goes out within the hour.');
        $sent = (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND budgeted_at IS NOT NULL");
        self::assertLessThanOrEqual(10, $sent, 'Both campaigns together stay below the site limit minus the reserve of 10 and the share of the sign-ups.');
        self::assertSame(10, (int) $this->db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign_recipient'), 'The rate is one for all campaigns, not one per campaign.');
    }

    /** #1322: import and sign-up confirmations share the capped newsletter quota, so a large import never starves reset and contact mail. */
    public function testALargeImportAtTheDefaultLimitLeavesRoomForResetAndContactMail(): void
    {
        MailWorker::settings(self::getContainer(), 25);
        $csv = "email\n" . implode("\n", array_map(static fn (int $i): string => "bulk{$i}@example.org", range(1, 140))) . "\n";
        $report = self::getContainer()->get(ImportSubscribers::class)($csv, false, '', 'admin-1');
        self::assertSame([140, 10, 130], [$report['created'], $report['mailed'], $report['waiting']], 'Site limit 25 minus the reserve of 10, minus the share of the sign-ups.');
        $reset = MailWorker::queue(self::getContainer(), 'staff@example.com', 'visitor', fields: ['message' => 'Reset', 'url' => 'https://example.com/x', 'label' => 'Go'], occasion: 'probe-button');
        $contact = MailWorker::queue(self::getContainer(), 'office@example.com', 'operator', occasion: 'probe-notice');
        $server = new RecordingTransport([RecordingTransport::ACCEPT], self::getContainer()->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        $handler = MailWorker::handler(self::getContainer(), $server, 'worker-a', $this->clock());

        foreach ($this->db()->fetchFirstColumn("SELECT id FROM mail_intent WHERE status = 'queued' ORDER BY created_at, id") as $id) {
            $handler(new SendMailIntent((string) $id));
        }
        self::assertSame(\App\Core\Mail\Domain\MailIntentStatus::Accepted, MailWorker::intent(self::getContainer(), $reset)->status());
        self::assertSame(\App\Core\Mail\Domain\MailIntentStatus::Accepted, MailWorker::intent(self::getContainer(), $contact)->status());
        self::assertSame(0, self::getContainer()->get(SendWaitingConfirmations::class)(), 'The waiting rows queue nothing while the hour holds its quota.');
        $this->clock()->advance(3601);
        self::assertSame(10, self::getContainer()->get(SendWaitingConfirmations::class)(), 'The next hour mails the next share.');
    }

    /** Review N1: a change that commits between the read and the write of a campaign is refused, not overwritten. */
    public function testAnEditThatLosesTheRaceAgainstTheStartIsRefused(): void
    {
        self::subscriber('a@example.org');
        $id = $this->scheduled(self::campaignBody());
        $stale = $this->campaign($id);
        self::db()->executeStatement("UPDATE newsletter_campaign SET status = 'sending', version = version + 1 WHERE id = ?", [$id]);
        $stale->edit('Rewritten', self::campaignBody('Rewritten')['content'], $this->clock()->now());

        $this->expectException(\App\Core\Newsletter\Application\CampaignVersionConflict::class);
        self::getContainer()->get(Campaigns::class)->save($stale);
    }

    /** Review N3 and N4: the access export names the campaign mails without a link, and an admin view never shows the unsubscribe token. */
    public function testTheAccessExportListsCampaignMailsAndTheAdminViewMasksTheToken(): void
    {
        $id = self::subscriber('a@example.org');
        $this->scheduled(self::campaignBody('Autumn news'));
        $this->plan(600)();
        $this->deliver();
        $mails = self::getContainer()->get(\App\Core\Newsletter\Application\SubscriberAccess::class)->of($id)['mails'] ?? [];
        $campaignMails = array_values(array_filter($mails, static fn (array $mail): bool => 'newsletter' === $mail['kind']));

        self::assertCount(1, $campaignMails);
        self::assertSame(['Autumn news', 'accepted'], [$campaignMails[0]['campaign'], $campaignMails[0]['delivery']]);
        self::assertStringNotContainsString('unsubscribe', json_encode($mails, \JSON_THROW_ON_ERROR));

        $token = $this->tokens()->unsubscribeToken($id);
        $masked = \App\Core\Mail\Presentation\Api\MailOutboxProvider::masked("List-Unsubscribe: <https://news.example.com/newsletter/unsubscribe/{$token}>\nhttps://x.example/newsletter/unsubscribe/{$token}?a=1");
        self::assertStringNotContainsString($token, $masked);
        self::assertStringContainsString('/newsletter/unsubscribe/redacted>', $masked);
    }

    /** R-30-26: whatever the lists and the segment say, only `confirmed` people are counted, scheduled and selected; the schedule confirms the count of the target. */
    public function testListsAndSegmentsSelectOnlyConfirmedPeopleAndTheScheduleCountsTheTarget(): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageLists::class);
        $lists = $c->get(NewsletterLists::class);
        $news = $manage->saveList(null, ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true], 'admin-1')['id'];
        $ids = ['ada' => self::subscriber('ada@example.org'), 'bob' => self::subscriber('bob@example.org', 'de'), 'cy' => self::subscriber('cy@example.org', 'en', 'pending'), 'di' => self::subscriber('di@example.org', 'en', 'unsubscribed'), 'ed' => self::subscriber('ed@example.org')];
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET status = 'blocked' WHERE email = 'ed@example.org'");

        foreach (['ada', 'bob', 'cy', 'di', 'ed'] as $name) {
            $lists->replace($ids[$name], [$news], $this->clock()->now());
        }
        // `outsider` is confirmed but on no list; he is reached by the default target and by nothing that names a list.
        self::subscriber('outsider@example.org');
        $audience = $c->get(CampaignAudience::class);
        $segment = $manage->saveSegment(null, ['name' => 'Germans on news', 'criteria' => ['list' => $news, 'locale' => 'de']], 'admin-1');

        self::assertSame(['de' => 1, 'en' => 2], $audience->perLocale(new CampaignTarget()), 'The default is every confirmed person who is not blocked, unsubscribed or pending.');
        self::assertSame(['de' => 1, 'en' => 1], $audience->perLocale(new CampaignTarget([$news])), 'A list reaches its confirmed members only.');
        self::assertSame(['de' => 1], $audience->perLocale(new CampaignTarget([], $segment['criteria'])), 'A segment is a filter over confirmed people.');
        self::assertSame(['en' => 1], $audience->perLocale(new CampaignTarget([$news], ['locale' => 'en'])));
        self::assertSame([], $audience->perLocale(new CampaignTarget([], ['from' => '2000-01-01', 'to' => '2000-01-02'])), 'A day range before every sign-up selects nobody.');

        $body = self::campaignBody() + ['target' => ['lists' => [$news], 'segmentId' => '']];
        $id = $c->get(WriteCampaign::class)->create($body, 'admin-1');
        $campaign = $this->campaign($id);
        $campaign->markTested($this->clock()->now());
        $c->get(Campaigns::class)->save($campaign);
        $run = $c->get(RunCampaign::class);
        self::assertSame(2, $run->audience($id)['recipients'], 'The audience the administrator is shown is the target, not everyone (3).');
        $run->schedule($id, $this->clock()->now(), 2, 'admin-1');
        $this->plan(600)();
        $this->deliver();
        self::assertEqualsCanonicalizing(['ada@example.org', 'bob@example.org'], $this->selectedAddresses(), 'Only the confirmed members of the list were selected.');
        self::assertSame(2, $this->counters($id)['accepted']);
    }

    public function testLeavingATopicStopsOnlyMailThatNoLongerMatches(): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageLists::class);
        $news = $manage->saveList(null, ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true], 'admin')['id'];
        $events = $manage->saveList(null, ['key' => 'events', 'names' => ['en' => 'Events'], 'public' => true], 'admin')['id'];
        $id = self::subscriber('reader@example.org');
        $lists = $c->get(NewsletterLists::class);
        $lists->replace($id, [$news, $events], $this->clock()->now());
        $newsOnly = $this->scheduled(self::campaignBody() + ['target' => ['lists' => [$news]]]);
        $either = $this->scheduled(self::campaignBody('Both topics') + ['target' => ['lists' => [$news, $events]]]);
        $all = $this->scheduled(self::campaignBody('Everyone'));
        self::assertSame(3, $this->plan(600)());

        $token = $c->get(NewsletterTokens::class)->preferencesToken($id);
        $c->get(PreferenceCentre::class)->update($token, 'en', [$events]);
        self::assertSame([$events], $lists->listsOf($id));

        $locks = $c->get('app.limiter_lock_factory');
        \assert($locks instanceof LockFactory);
        $preferenceLock = $locks->createLock('newsletter-subscriber-' . $id);
        $server = new RecordingTransport(dispatcher: $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class), onSend: static function () use ($preferenceLock): void {
            self::assertFalse($preferenceLock->acquire(), 'Preferences cannot change between the final check and SMTP acceptance.');
        });
        $handler = MailWorker::handler($c, $server, 'worker-a', $this->clock());

        self::assertTrue($preferenceLock->acquire());

        try {
            $handler(new SendMailIntent((string) $this->db()->fetchOne("SELECT id FROM mail_intent WHERE occasion = 'newsletter' LIMIT 1")));
            self::assertSame(['queued' => 3], $this->statusCounts());
            self::assertCount(0, $server->accepted);
        } finally {
            $preferenceLock->release();
        }

        foreach ($this->db()->fetchFirstColumn("SELECT id FROM mail_intent WHERE occasion = 'newsletter'") as $intent) {
            $message = new SendMailIntent((string) $intent);
            $handler($message);
            $handler($message);
        }
        self::assertCount(2, $server->accepted);
        self::assertSame(['accepted' => 2, 'cancelled' => 1], $this->statusCounts());
        self::assertSame(1, $this->counters($newsOnly)['skipped']);
        self::assertSame(1, $this->counters($either)['accepted']);
        self::assertSame(1, $this->counters($all)['accepted']);
    }

    public function testLeavingTheCampaignSegmentStopsQueuedMailEvenWhenTheListStillMatches(): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageLists::class);
        $list = $manage->saveList(null, ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true], 'admin')['id'];
        $segment = $manage->saveSegment(null, ['name' => 'English', 'criteria' => ['locale' => 'en']], 'admin');
        $id = self::subscriber('reader@example.org');
        $c->get(NewsletterLists::class)->replace($id, [$list], $this->clock()->now());
        $this->scheduled(self::campaignBody() + ['target' => ['lists' => [$list], 'segmentId' => $segment['id']]]);
        self::assertSame(1, $this->plan(600)());

        $token = $c->get(NewsletterTokens::class)->preferencesToken($id);
        $c->get(PreferenceCentre::class)->update($token, 'de', [$list]);
        self::assertCount(0, $this->deliver());
        self::assertSame(['cancelled' => 1], $this->statusCounts());
    }

    /** R-30-35: a retry restarts what may be restarted exactly once and asks consent and suppression again. */
    public function testTheRetryIsIdempotentAndAsksConsentAgain(): void
    {
        $c = self::getContainer();

        foreach (['ada', 'bob', 'cy', 'di'] as $name) {
            self::subscriber($name . '@example.org');
        }
        $id = $this->scheduled(self::campaignBody());
        $this->plan(6000)();
        self::assertSame(['queued' => 4], $this->statusCounts());
        $this->db()->executeStatement("UPDATE mail_intent SET status = 'failed', attempts = 3, failure_reason = 'smtp 421 try later' WHERE occasion = 'newsletter'");
        $this->db()->executeStatement("UPDATE mail_intent SET failure_reason = 'suppressed' WHERE occasion = 'newsletter' AND address = 'di@example.org'");
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET status = 'unsubscribed' WHERE email = 'cy@example.org'");

        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $failures = $c->get(CampaignFailures::class);
        self::assertSame(['restarted' => 2, 'skipped' => 2], $failures->retry($id, 'admin-1'), 'The unsubscribed person and the suppressed address are not restarted.');
        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        self::assertSame(['restarted' => 0, 'skipped' => 2], $failures->retry($id, 'admin-1'), 'A second retry restarts nobody twice.');
        $this->deliver();
        self::assertEqualsCanonicalizing(['ada@example.org', 'bob@example.org'], array_map(static fn (Email $mail): string => $mail->getTo()[0]->getAddress(), $this->accepted));
        self::assertSame(['accepted' => 2, 'failed' => 2], $this->statusCounts());
    }

    public function testRetryPagesPastIneligibleFailuresAndCountsAllFailuresWithinTheQuota(): void
    {
        $c = self::getContainer();

        foreach (range(1, 205) as $i) {
            self::subscriber('old' . $i . '@example.org');
        }

        foreach (range(1, 4) as $i) {
            self::subscriber('eligible' . $i . '@example.org');
        }
        $id = $this->scheduled(self::campaignBody());
        $plan = $this->plan(6000);

        for ($minute = 0; $minute < 3; ++$minute) {
            $plan();
            $this->db()->executeStatement("UPDATE mail_intent SET status = 'failed', attempts = 3, failure_reason = 'smtp 421 try later' WHERE occasion = 'newsletter'");
            $this->clock()->advance(60);
        }
        self::assertSame(['failed' => 209], $this->statusCounts());
        $this->db()->executeStatement("UPDATE mail_intent SET failure_reason = 'suppressed', created_at = ? WHERE occasion = 'newsletter' AND address LIKE 'old%'", [$this->clock()->now()->modify('-1 day')->format('Y-m-d H:i:s')]);
        // Mix suppression, withdrawn consent and a missing recipient reference across the page boundary.
        $this->db()->executeStatement("UPDATE mail_intent SET failure_reason = 'smtp 421 try later' WHERE address IN ('old204@example.org', 'old205@example.org')");
        $this->db()->executeStatement("UPDATE newsletter_subscriber SET status = 'unsubscribed' WHERE email = 'old204@example.org'");
        $unknown = $this->db()->fetchOne("SELECT record_id FROM mail_intent WHERE address = 'old205@example.org'");
        $this->db()->executeStatement('DELETE FROM newsletter_campaign_recipient WHERE ref = ?', [$unknown]);
        $this->clock()->advance(7200);
        MailWorker::settings($c, 5);
        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $failures = $c->get(CampaignFailures::class);
        $quota = $c->get(NewsletterQuota::class);
        self::assertSame(2, $quota->remaining());

        self::assertSame(['restarted' => 2, 'skipped' => 205], $failures->retry($id, 'admin-1'));
        self::assertSame(0, $quota->remaining());
        self::assertSame(['failed' => 207, 'queued' => 2], $this->statusCounts());
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND status = 'queued' AND address LIKE 'old%'"));
        self::assertSame(['restarted' => 0, 'skipped' => 0], $failures->retry($id, 'admin-1'), 'A full quota admits no more retries.');

        MailWorker::settings($c, 25);
        self::assertSame(['restarted' => 2, 'skipped' => 205], $failures->retry($id, 'admin-1'), 'The remaining eligible failures are reachable too.');
        self::assertSame(['restarted' => 0, 'skipped' => 205], $failures->retry($id, 'admin-1'), 'Exhausting all pages restarts nobody twice.');
        self::assertSame(['failed' => 205, 'queued' => 4], $this->statusCounts());
    }

    /** #1332: a retried mail is charged to the hourly quota again, so a retry after the first hour cannot bypass the limits. */
    public function testARetryChargesTheHourlyQuotaAgain(): void
    {
        $c = self::getContainer();
        MailWorker::settings($c, 25);

        foreach (['ada', 'bob', 'cy', 'di'] as $name) {
            self::subscriber($name . '@example.org');
        }
        $id = $this->scheduled(self::campaignBody());
        $plan = $this->plan(6000);

        for ($minute = 0; $minute < 6; ++$minute) {
            $plan();
            $this->clock()->advance(60);
        }
        self::assertSame(4, $c->get(CampaignRecipients::class)->countOf($id));
        $this->clock()->advance(7200);
        $quota = $c->get(NewsletterQuota::class);
        self::assertSame(10, $quota->remaining(), 'Two hours later the first charge has expired.');
        $this->db()->executeStatement("UPDATE mail_intent SET status = 'failed', attempts = 3, failure_reason = 'smtp 421 try later' WHERE occasion = 'newsletter'");
        $c->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        $failures = $c->get(CampaignFailures::class);

        self::assertSame(['restarted' => 4, 'skipped' => 0], $failures->retry($id, 'admin-1'));
        self::assertSame(6, $quota->remaining(), 'The restarted mails are charged again.');
        self::assertSame(0, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND budgeted_at IS NOT NULL"), 'The restart clears the first charge of the site budget, the next claim charges it again.');
        $this->deliver();
        self::assertSame(4, (int) $this->db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND budgeted_at IS NOT NULL"), 'The delivery charges the site budget again.');
        self::assertSame(6, $quota->remaining(), 'The same four rows are not charged twice within the hour.');
    }

    /** R-30-31: an image is a reference to a released media asset and becomes an absolute public address; every other source is refused. */
    public function testImagesComeFromTheMediaLibraryOnly(): void
    {
        $c = self::getContainer();
        $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
        $hash = hash('sha256', 'image');
        $asset = new \App\Core\Media\Domain\MediaAsset('0190aaaa-0000-7000-8000-000000000001', $hash);
        $asset->addVariant(480, 270, 9000);
        $asset->addVariant(960, 540, 21000);
        $asset->markReady();
        $draft = new \App\Core\Media\Domain\MediaAsset('0190aaaa-0000-7000-8000-000000000002', hash('sha256', 'draft'));
        $draft->addVariant(480, 270, 9000);
        $draft->markReady();
        $asset->alt = ['en' => 'The hall'];
        $em->persist($asset);
        $em->persist($draft);
        $em->flush();
        $asset->decideRelease(array_map(static fn (array $variant): array => ['name' => $variant['name'], 'mime' => $variant['mime'], 'width' => $variant['width'], 'height' => $variant['height'], 'bytes' => $variant['bytes'], 'checksum' => 'x'], $asset->toItem()['variants']), ['by' => 'test']);
        $em->flush();
        $renderer = new \App\Core\Newsletter\Application\CampaignRenderer($c->get(\App\Core\Shared\Application\MailMarkdownRenderer::class), 'https://news.example.com', $c->get(\App\Core\Media\Application\MediaReferences::class));

        $rendered = $renderer->render("Look:\n\n![The \"hall\"](media:0190AAAA-0000-7000-8000-000000000001)\n\n![x](media:0190aaaa-0000-7000-8000-000000000002)\n\n![t](https://evil.example/p.png)", 'en');
        self::assertStringContainsString('<img src="https://news.example.com/media/0190aaaa-0000-7000-8000-000000000001/' . $asset->releasedProfile . '/960.webp" alt="The &quot;hall&quot;" width="600"', $rendered['html']);
        self::assertSame(1, substr_count($rendered['html'], '<img '), 'An unreleased asset and a remote address render nothing.');
        self::assertStringContainsString('[The "hall"]', $rendered['text']);

        // #1332: the placeholder of an image never builds markup inside a tag: a media reference in a link address leaves the attribute intact.
        $canary = $renderer->render('[go](https://example.com/![a](media:0190aaaa-0000-7000-8000-000000000001)) [![ok](media:0190aaaa-0000-7000-8000-000000000001)](https://example.com/p)', 'en');
        self::assertSame(1, substr_count($canary['html'], '<img '), 'Only the image in a text position is built.');
        preg_match_all('~<a href="([^"]*)"~', $canary['html'], $hrefs);
        self::assertSame(['https://example.com/', 'https://example.com/p'], array_values(array_unique($hrefs[1])), 'The link address holds no image markup.');
        self::assertStringNotContainsString('BXIMG', $canary['html'], 'No placeholder reaches the mail.');

        $write = $c->get(WriteCampaign::class);

        foreach (['![t](https://evil.example/p.png)', '![t](/media/x/y.webp)', '![t](data:image/png;base64,AAAA)', '![x](media:0190aaaa-0000-7000-8000-000000000002)', '![x](media:0190aaaa-0000-7000-8000-0000000000ff)'] as $body) {
            try {
                $write->create(['name' => 'Img', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]], 'admin-1');
                self::fail('The image source was accepted: ' . $body);
            } catch (Rejected $refused) {
                self::assertContains($refused->violations[0]['code'], ['image_source', 'image_not_public'], $body);
            }
        }

        // #2598: a linked document that is unknown, or an image and no document, stops the campaign the same way.
        foreach (['[list](media:0190aaaa-0000-7000-8000-0000000000ff)', '[list](media:0190aaaa-0000-7000-8000-000000000001)'] as $body) {
            try {
                $write->create(['name' => 'Doc', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body]]], 'admin-1');
                self::fail('The document link was accepted: ' . $body);
            } catch (Rejected $refused) {
                self::assertSame([['field' => 'content.en.body', 'code' => 'document_not_public']], $refused->violations, $body);
            }
        }

        self::assertTrue($em->isOpen(), 'Rejecting campaign media must leave the next draft writable.');

        // Sending checks again: a document withdrawn after saving, and a link that cannot be read, stop the schedule.
        foreach (['[list](media:0190aaaa-0000-7000-8000-0000000000ff)' => 'document_not_public', '[a [nested] list](media:0190aaaa-0000-7000-8000-0000000000ff)' => 'media_link_invalid'] as $body => $code) {
            $id = $write->create(['name' => 'Later', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'Fine. [Unsubscribe]({{unsubscribeUrl}})']]], 'admin-1');
            $campaign = $this->campaign($id);
            $campaign->edit('Later', ['en' => ['subject' => 'S', 'preheader' => '', 'body' => $body . ' [Unsubscribe]({{unsubscribeUrl}})']], $this->clock()->now());
            $campaign->markTested($this->clock()->now());
            $c->get(Campaigns::class)->save($campaign);

            try {
                $c->get(RunCampaign::class)->schedule($id, $this->clock()->now(), 0, 'admin-1');
                self::fail('Scheduled with: ' . $body);
            } catch (Rejected $refused) {
                self::assertSame([['field' => 'content.en.body', 'code' => $code]], $refused->violations, $body);
            }
            // The refused write closed the entity manager; a request starts with a fresh one.
            $c->get('doctrine')->resetManager();
        }

        // The accepted media reference goes through the real layout to the recipient: an absolute public address, no other image.
        self::subscriber('ada@example.org');
        $this->scheduled(['name' => 'Img', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => "![ok](media:0190aaaa-0000-7000-8000-000000000001)\n\n[Unsubscribe]({{unsubscribeUrl}})"]]]);
        $this->plan(600)();
        $mails = $this->deliver();
        self::assertCount(1, $mails);
        self::assertMailLogo((string) $mails[0]->getHtmlBody(), bodyImages: 1);
        self::assertMatchesRegularExpression('~<img src="https?://[^/"]+/media/0190aaaa-0000-7000-8000-000000000001/[^"]+/960\.webp"~', (string) $mails[0]->getHtmlBody());
    }

    /**
     * The worker keeps a rendered campaign between recipients, but not the media in it: a document that is renamed or
     * withdrawn, and an image that is withdrawn, are seen by the next mail of the same worker (#2598).
     */
    public function testTheNextMailOfTheSameWorkerSeesARenamedOrWithdrawnMedium(): void
    {
        $c = self::getContainer();
        $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
        $documentId = '0190aaaa-0000-7000-8000-0000000000d7';
        $imageId = '0190aaaa-0000-7000-8000-0000000000e7';
        $document = new \App\Core\Media\Domain\MediaAsset($documentId, hash('sha256', 'document'), 'document');
        $document->title = ['en' => 'Price list'];
        $document->mime = 'application/pdf';
        $document->markReady();
        $image = new \App\Core\Media\Domain\MediaAsset($imageId, hash('sha256', 'picture'));
        $image->alt = ['en' => 'The hall'];
        $image->addVariant(480, 270, 9000);
        $image->markReady();
        $em->persist($document);
        $em->persist($image);
        $em->flush();
        $document->name('price-list');
        $document->decideRelease([['name' => 'file', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => $document->hash]], ['by' => 'test']);
        $image->decideRelease([['name' => 'w480', 'mime' => 'image/webp', 'width' => 480, 'height' => 270, 'bytes' => 9000, 'checksum' => 'x']], ['by' => 'test']);
        $em->flush();

        foreach (['ada@example.org', 'bob@example.org', 'cyd@example.org'] as $address) {
            self::subscriber($address);
        }
        $this->scheduled(['name' => 'Doc', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => "Read the [price list](media:{$documentId}).\n\n![hall](media:{$imageId})\n\n[Unsubscribe]({{unsubscribeUrl}})"]]]);
        $this->plan(600)();
        $next = function (): string {
            $mails = $this->deliver(1);
            self::assertCount(1, $mails);

            return (string) $mails[0]->getHtmlBody();
        };
        $change = static function (string $id, \Closure $change) use ($c): void {
            $em = $c->get(\Doctrine\ORM\EntityManagerInterface::class);
            $asset = $em->find(\App\Core\Media\Domain\MediaAsset::class, $id);
            self::assertNotNull($asset);
            $change($asset);
            $em->flush();
        };

        $first = $next();
        self::assertStringContainsString('/price-list.pdf', $first);
        self::assertStringContainsString('/media/' . $imageId . '/', $first);

        $change($documentId, static fn (\App\Core\Media\Domain\MediaAsset $asset) => $asset->name('new-list'));
        $second = $next();
        self::assertStringContainsString('/new-list.pdf', $second);
        self::assertStringNotContainsString('/price-list.pdf', $second);

        $change($documentId, static fn (\App\Core\Media\Domain\MediaAsset $asset) => $asset->decideRelease(null, ['by' => 'test']));
        $change($imageId, static fn (\App\Core\Media\Domain\MediaAsset $asset) => $asset->decideRelease(null, ['by' => 'test']));
        $third = $next();
        self::assertStringContainsString('Read the price list.', $third);
        self::assertStringNotContainsString($documentId, $third);
        self::assertStringNotContainsString($imageId, $third);
    }

    /** @return array<string, int> the mail of campaigns by delivery state */
    private function statusCounts(): array
    {
        /** @var array<string, int> $counts */
        $counts = array_map(intval(...), $this->db()->fetchAllKeyValue("SELECT status, COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' GROUP BY status ORDER BY status"));

        return $counts;
    }

    /** @param array<string, mixed> $body */
    private function scheduled(array $body): string
    {
        $id = self::getContainer()->get(WriteCampaign::class)->create($body, 'admin-1');
        $campaign = $this->campaign($id);
        $campaign->markTested($this->clock()->now());
        self::getContainer()->get(Campaigns::class)->save($campaign);
        $count = array_sum(self::getContainer()->get(CampaignAudience::class)->perLocale(new CampaignTarget()));
        self::getContainer()->get(RunCampaign::class)->schedule($id, $this->clock()->now(), $count, 'admin-1');

        return $id;
    }

    private function plan(int $ratePerHour, ?CampaignAudience $audience = null, ?MailDispatcher $mails = null): PlanCampaignSending
    {
        $c = self::getContainer();
        $lockFactory = $c->get('app.limiter_lock_factory');
        \assert($lockFactory instanceof LockFactory);

        return new PlanCampaignSending(
            $c->get(\App\Core\Newsletter\Application\NewsletterHolds::class),
            $c->get(Campaigns::class),
            $c->get(CampaignRecipients::class),
            $audience ?? $c->get(CampaignAudience::class),
            $c->get(MailSendingGate::class),
            $c->get(MailSuppressionLookup::class),
            $mails ?? $c->get(MailDispatcher::class),
            $c->get(QueueBacklog::class),
            $c->get(AntiSpamSettings::class),
            $this->tokens(),
            $c->get(SiteBrandReader::class),
            $c->get(OperatorMailFooter::class),
            $c->get(Transaction::class),
            $this->clock(),
            new NullLogger(),
            $lockFactory,
            $rate = new CampaignRate($c->get(MailSendingGate::class), $ratePerHour, 10),
            new NewsletterQuota($rate, $c->get(CampaignRecipients::class), $c->get(Subscribers::class), $this->clock()),
        );
    }

    /** The unsubscribe links are `https` as in production; the test environment's base URL is plain `http`. */
    private function tokens(): NewsletterTokens
    {
        return new NewsletterTokens('campaign-test-secret-0123456789', 'https://news.example.com', $this->clock(), 90);
    }

    /** @return list<Email> the mails the server accepted by this delivery (at most `$limit` queued intents are offered) */
    private function deliver(int $limit = 1000): array
    {
        $c = self::getContainer();
        $before = \count($this->accepted);
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        $handler = MailWorker::handler($c, $server, 'worker-a', $this->clock());

        foreach ($this->db()->fetchFirstColumn("SELECT id FROM mail_intent WHERE occasion = 'newsletter' AND status = 'queued' ORDER BY created_at, id LIMIT " . $limit) as $id) {
            $handler(new SendMailIntent((string) $id));
        }

        /** @var list<Email> $mails */
        $mails = $server->accepted;
        $this->accepted = [...$this->accepted, ...$mails];
        self::assertCount($before + \count($mails), $this->accepted);

        return $mails;
    }

    /** @return list<string> the addresses of the subscribers selected so far, in the order of their selection */
    private function selectedAddresses(): array
    {
        return array_map(strval(...), $this->db()->fetchFirstColumn('SELECT s.email FROM newsletter_campaign_recipient r JOIN newsletter_subscriber s ON s.id = r.subscriber_id ORDER BY r.created_at, s.id'));
    }

    /** @return array<string, int> */
    private function counters(string $campaign): array
    {
        return self::getContainer()->get(\App\Core\Newsletter\Application\CampaignViews::class)->counters($this->campaign($campaign));
    }

    private function campaign(string $id): Campaign
    {
        self::getContainer()->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();

        return self::getContainer()->get(Campaigns::class)->byId($id) ?? throw new \LogicException('The campaign is gone.');
    }

    private function suppress(string $address): void
    {
        $suppressions = self::getContainer()->get(\App\Core\Mail\Application\MailSuppressions::class);
        $suppressions->add(new \App\Core\Mail\Domain\MailSuppression(Uuid::v7()->toRfc4122(), $address, 'bounced', '5.1.1', $this->clock()->now()));
    }

    private function clock(): MutableClock
    {
        return $this->time ??= new MutableClock();
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
