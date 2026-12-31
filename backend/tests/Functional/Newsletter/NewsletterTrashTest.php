<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignMailGuard;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\ConfirmSubscription;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\ListConsent;
use App\Core\Newsletter\Application\ManageSubscribers;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Newsletter\Application\NewsletterConfirmMailGuard;
use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\SubscriberDirectory;
use App\Core\Newsletter\Application\SubscriberFilter;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Application\TestCampaign;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Newsletter\Infrastructure\Scheduler\SendWaitingConfirmationsTask;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\SharedLockInterface;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class NewsletterTrashTest extends ApiTestCase
{
    use NewsletterSignups;
    use StaffAccounts {
        NewsletterSignups::db insteadof StaffAccounts;
    }

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private ?Client $client = null;
    private ?EntityManagerInterface $em = null;
    private MutableClock $clock;

    /** @var list<string> */
    private array $tables = [];

    #[\Override]
    protected function setUp(): void
    {
        parent::setUp();
        $this->client = $this->signupClient();
        $this->clock = $this->controlledClock();
        $this->em = self::getContainer()->get(EntityManagerInterface::class);
        $this->tables = array_map(static fn (\Doctrine\DBAL\Schema\Name\OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(), self::db()->createSchemaManager()->introspectTableNames());
    }

    #[\Override]
    protected function tearDown(): void
    {
        $this->em?->clear();
        self::getClient(null);
        // API Platform keeps a second static client reference and exposes no reset method.
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        $this->client = null;
        $this->em = null;
        parent::tearDown();
        gc_collect_cycles();
    }

    public function testTrashLifecycle(): void
    {
        // One kernel and fixture seed; savepoints isolate the scenarios without retaining more containers.
        foreach ([$this->retention(...), $this->restoredRetention(...), $this->restoreWaiting(...), $this->importReport(...), $this->confirmationRace(...), $this->publicSignups(...), $this->limitedSignups(...), $this->waitingSignups(...), $this->unsubscribeInTrash(...), $this->audiences(...), $this->staffLifecycle(...)] as $scenario) {
            self::db()->createSavepoint('trash_scenario');

            try {
                $scenario();
            } finally {
                self::db()->rollbackSavepoint('trash_scenario');
                self::db()->releaseSavepoint('trash_scenario');
                $this->em?->clear();
            }
        }
    }

    public function testExhaustedSignupLimitsNeverReadSubscribers(): void
    {
        $c = self::getContainer();
        $client = $this->client ?? throw new \LogicException('Missing client.');
        $budgets = $c->get(NewsletterBudgets::class);
        $at = $this->clock->now();
        $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), 'limited@example.org', 'en', 'v1', $at);
        $subscriber->trash();
        $this->em?->persist($subscriber);
        $this->em?->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, 'newsletter', 'requested', 'v1', 'en', 'form', $at));
        $this->em?->flush();
        $rows = TableSnapshot::table(self::db(), 'newsletter_subscriber');
        $consents = TableSnapshot::table(self::db(), 'newsletter_consent');
        $subscribers = self::createMock(Subscribers::class);
        $subscribers->expects(self::never())->method('byEmail');
        $subscribers->expects(self::never())->method('save');
        $c->set(Subscribers::class, $subscribers);

        foreach (['client', 'address'] as $limit) {
            $this->clock->advance(3601);

            for ($i = 0; $i < ('client' === $limit ? 5 : 3); ++$i) {
                self::assertTrue($budgets->admitSignup('client' === $limit ? '198.51.100.192' : 'other-' . $i, 'address' === $limit ? $subscriber->email : 'other-' . $i . '@example.org'));
            }
            $response = $this->signup($client, $this->signupPayload($subscriber->email, now: $this->clock->now()->getTimestamp()), '198.51.100.192');
            self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
            self::assertSame($rows, TableSnapshot::table(self::db(), 'newsletter_subscriber'));
            self::assertSame($consents, TableSnapshot::table(self::db(), 'newsletter_consent'));
            self::assertSame(0, $this->mails());
        }
    }

    private function retention(): void
    {
        $clock = $this->clock;
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $now = $clock->now();

        foreach (['mailed' => 15, 'web' => 8, 'import' => 57, 'recent-mail' => 14, 'recent-web' => 7, 'recent-import' => 56, 'confirmed' => 100] as $kind => $days) {
            $at = $now->modify('-' . $days . ' days');
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $kind . '@example.org', 'en', 'v1', $at);

            if (str_contains($kind, 'mail')) {
                $subscriber->requestConsent(hash('sha256', $kind), 'en', 'v1', $at);
            }

            if ('confirmed' === $kind) {
                $subscriber->adoptConsent($at);
            }
            $em->persist($subscriber);
            $em->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, 'newsletter', 'requested', 'v1', 'en', str_contains($kind, 'import') ? 'import' : 'form', $at));
        }
        $em->flush();
        $counts = $this->tableCounts();
        $retention = self::getContainer()->get(EraseSubscriber::class);
        self::assertSame(3, $retention->trashPending());
        self::assertSame($counts, $this->tableCounts(), 'Retention deletes no row from any table.');
        self::assertSame(['import@example.org', 'mailed@example.org', 'web@example.org'], self::db()->fetchFirstColumn("SELECT email FROM newsletter_subscriber WHERE status = 'trash' ORDER BY email"));
        self::assertSame(3, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE status = 'trash' AND restoration_status = 'pending' AND confirm_hash IS NULL"));
        $snapshot = self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id');
        self::assertSame(0, $retention->trashPending());
        self::assertSame($snapshot, self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id'));
        self::assertSame($counts, $this->tableCounts());
        $clock->advance(1);
        self::assertSame(3, $retention->trashPending(), 'The exact 7/14/56-day boundaries expire only after the existing periods.');
        self::assertSame(['confirmed'], self::db()->fetchFirstColumn("SELECT status FROM newsletter_subscriber WHERE email = 'confirmed@example.org'"));
    }

    private function staffLifecycle(): void
    {
        $client = $this->client ?? throw new \LogicException('Missing client.');
        self::signInAs($client, self::staff('admin-trash@example.org'));
        $c = self::getContainer();
        $now = $c->get(Clock::class)->now();
        $list = new NewsletterList(Uuid::v7()->toRfc4122(), 'trash-evidence', ['en' => 'Evidence'], true, $now);
        $lists = $c->get(NewsletterLists::class);
        $lists->save($list);

        foreach ([SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed, SubscriberStatus::Bounced, SubscriberStatus::Blocked] as $status) {
            $subscriber = $this->person($status);
            $id = $subscriber->id;
            $path = '/api/admin/newsletter/subscribers/' . $id;
            $lists->replace($id, [$list->id], $now);
            $consents = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$id]);
            $mailCount = $this->mails();
            self::assertSame(409, $client->request('DELETE', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => new \stdClass()])->getStatusCode());

            foreach (['trash', 'trash'] as $action) {
                self::assertSame(204, $client->request('POST', $path . '/' . $action, ['headers' => ['Origin' => 'http://localhost'], 'json' => new \stdClass()])->getStatusCode());
            }
            $trashed = $c->get(Subscribers::class)->byId($id);
            self::assertInstanceOf(Subscriber::class, $trashed);
            $trashed->bounce();
            $c->get(Subscribers::class)->save($trashed);
            self::assertSame(['trash', $status->value, null], self::db()->fetchNumeric('SELECT status, restoration_status, confirm_hash FROM newsletter_subscriber WHERE id = ?', [$id]));
            self::assertSame([], $c->get(SubscriberDirectory::class)->page(new SubscriberFilter(), 1, 25)['items']);
            self::assertSame(1, $c->get(SubscriberDirectory::class)->count(new SubscriberFilter(status: 'trash')));
            self::assertFalse($c->get(CampaignAudience::class)->isConfirmed($id));
            self::assertSame(['members' => 0, 'confirmed' => 0], $lists->counts()[$list->id] ?? ['members' => 0, 'confirmed' => 0]);
            self::assertSame(409, $client->request('PUT', $path . '/lists', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['lists' => []]])->getStatusCode());
            self::assertSame(204, $client->request('POST', $path . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => new \stdClass()])->getStatusCode());
            self::assertSame([$status->value, null, null], self::db()->fetchNumeric('SELECT status, restoration_status, confirm_hash FROM newsletter_subscriber WHERE id = ?', [$id]));
            self::assertSame($mailCount, $this->mails(), 'Restore never queues mail.');
            self::assertSame('newsletter_confirm_obsolete', $c->get(NewsletterConfirmMailGuard::class)->refusal('newsletter_confirm', Subscriber::recordId($id, 1)));
            self::assertSame([$list->id], $lists->listsOf($id));
            self::assertSame($consents, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$id]));
            self::assertSame(409, $client->request('POST', $path . '/restore', ['headers' => ['Origin' => 'http://localhost'], 'json' => new \stdClass()])->getStatusCode());
            $c->get(ManageSubscribers::class)->trash($id, 'fixture');
            self::assertSame(204, $client->request('DELETE', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => new \stdClass()])->getStatusCode());

            foreach (['trash', 'restore', 'delete'] as $action) {
                self::assertSame(404, $client->request('delete' === $action ? 'DELETE' : 'POST', $path . ('delete' === $action ? '' : '/' . $action), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => new \stdClass()])->getStatusCode());
            }
            self::assertSame([], $lists->listsOf($id));
            self::assertSame([], self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$id]));
        }
    }

    private function publicSignups(): void
    {
        $client = $this->client ?? throw new \LogicException('Missing client.');
        $clock = $this->clock;
        $c = self::getContainer();

        foreach ([SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed, SubscriberStatus::Bounced, SubscriberStatus::Blocked] as $status) {
            $subscriber = $this->person($status, age: '-1 hour');
            $c->get(ManageSubscribers::class)->trash($subscriber->id, 'fixture');
            self::assertSame(410, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => str_repeat('A', 22)]])->getStatusCode());
            $before = $this->mails();
            $token = $c->get(NewsletterTokens::class)->unsubscribeToken($subscriber->id);
            $unsubscribe = $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]]);
            self::assertSame([204, ''], [$unsubscribe->getStatusCode(), $unsubscribe->getContent(false)]);
            $preference = $c->get(NewsletterTokens::class)->preferencesToken($subscriber->id);
            self::assertSame(404, $client->request('POST', '/api/newsletter/preferences/read', ['json' => ['token' => $preference]])->getStatusCode());
            self::assertSame(204, $client->request('POST', '/api/newsletter/preferences', ['json' => ['token' => $preference, 'locale' => 'de', 'lists' => []]])->getStatusCode());
            self::assertSame('en', $c->get(Subscribers::class)->byId($subscriber->id)?->locale());
            $response = $this->signup($client, $this->signupPayload($subscriber->email, now: $clock->now()->getTimestamp()));
            self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
            $refused = \in_array($status, [SubscriberStatus::Bounced, SubscriberStatus::Blocked], true);
            self::assertSame($refused ? 'trash' : 'pending', self::db()->fetchOne('SELECT status FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
            self::assertSame($before + ($refused ? 0 : 1), $this->mails());

            if (!$refused) {
                self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($subscriber->email)]])->getStatusCode());
            }
            $clock->advance(86401);
        }
    }

    private function restoreWaiting(): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageSubscribers::class);
        $mailed = $this->person(SubscriberStatus::Pending);
        $waiting = new Subscriber(Uuid::v7()->toRfc4122(), 'never-mailed@example.org', 'en', 'v1', $this->clock->now());
        $c->get(Subscribers::class)->save($waiting);
        $this->em?->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $waiting->id, 'newsletter', 'requested', 'v1', 'en', 'form', $this->clock->now()));
        $this->em?->flush();

        foreach ([$mailed, $waiting] as $subscriber) {
            $manage->trash($subscriber->id, 'fixture');
            $manage->restore($subscriber->id, 'fixture');
        }
        self::assertSame(0, $this->mails(), 'Restore itself queues nothing.');
        ($c->get(SendWaitingConfirmationsTask::class))();
        self::assertSame(1, $this->mails());
        self::assertSame(['never-mailed@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_intent WHERE occasion = 'newsletter_confirm'"));
        self::assertSame(1, $c->get(Subscribers::class)->byId($mailed->id)?->mailsSent(), 'An already sent link is not reissued by the task.');
    }

    private function importReport(): void
    {
        $c = self::getContainer();
        $live = $this->person(SubscriberStatus::Unsubscribed, '-live');
        $trash = $this->person(SubscriberStatus::Unsubscribed, '-trash');
        $c->get(ManageSubscribers::class)->trash($trash->id, 'fixture');
        $before = self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id');
        $mails = $this->mails();
        $report = $c->get(ImportSubscribers::class)("email\n" . $live->email . "\n" . $trash->email, false, '', 'fixture');
        self::assertSame(['unsubscribed' => 2], $report['reasons']);
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id'));
        self::assertSame($mails, $this->mails());
    }

    private function limitedSignups(): void
    {
        $c = self::getContainer();
        $client = $this->client ?? throw new \LogicException('Missing client.');
        $budgets = $c->get(NewsletterBudgets::class);

        foreach ([SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed] as $status) {
            foreach (['client', 'address', 'mail'] as $limit) {
                $this->clock->advance(3601);
                $subscriber = $this->person($status, '-' . $limit, '-1 hour');
                $c->get(ManageSubscribers::class)->trash($subscriber->id, 'fixture');
                $ip = '198.51.100.192';

                for ($i = 0; $i < ('mail' === $limit ? 100 : ('client' === $limit ? 5 : 3)); ++$i) {
                    if ('mail' === $limit) {
                        self::assertTrue($budgets->admitMail());
                    } else {
                        self::assertTrue($budgets->admitSignup('client' === $limit ? $ip : 'other-' . $i, 'address' === $limit ? $subscriber->email : 'other-' . $i . '@example.org'));
                    }
                }
                $before = $this->mails();
                $row = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]);
                $consents = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$subscriber->id]);
                $response = $this->signup($client, $this->signupPayload($subscriber->email, now: $this->clock->now()->getTimestamp()), $ip);
                self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
                self::assertSame($row, self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                self::assertSame($consents, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$subscriber->id]));
                self::assertSame($before, $this->mails(), $limit . ' exhaustion sends no mail.');
                $this->clock->advance(3601);
                ($c->get(SendWaitingConfirmationsTask::class))();
                self::assertSame($before, $this->mails(), 'The trashed row is not enrolled for a later mail.');
            }
        }
    }

    private function waitingSignups(): void
    {
        $c = self::getContainer();
        $client = $this->client ?? throw new \LogicException('Missing client.');
        MailWorker::settings($c, 25);

        foreach ([false, true] as $full) {
            $this->clock->advance(3601);

            // Use the sign-up share, leaving the global public budget available.
            for ($i = 0; $i < 5; ++$i) {
                $this->signup($client, $this->signupPayload('quota-' . (int) $full . '-' . $i . '@example.org', now: $this->clock->now()->getTimestamp()), '198.51.100.' . $i);
            }

            if ($full) {
                for ($i = 0; $i < 300; ++$i) {
                    $at = $this->clock->now();
                    $row = new Subscriber(Uuid::v7()->toRfc4122(), 'waiting-' . $i . '@example.org', 'en', 'v1', $at);
                    $this->em?->persist($row);
                    $this->em?->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $row->id, 'newsletter', 'requested', 'v1', 'en', 'form', $at));
                }
                $this->em?->flush();
            }

            foreach ([SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed] as $status) {
                $subscriber = $this->person($status, '-waiting-' . (int) $full, '-1 hour');
                $c->get(ManageSubscribers::class)->trash($subscriber->id, 'fixture');
                $row = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]);
                $consents = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$subscriber->id]);
                $before = $this->mails();
                $response = $this->signup($client, $this->signupPayload($subscriber->email, now: $this->clock->now()->getTimestamp()), '198.51.100.192');
                self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
                self::assertSame($before, $this->mails());

                if ($full) {
                    self::assertSame($row, self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                    self::assertSame($consents, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$subscriber->id]));
                } else {
                    self::assertSame(['pending', null, null], self::db()->fetchNumeric('SELECT status, confirm_hash, confirm_mailed_at FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                }
            }

            if (!$full) {
                $this->clock->advance(3601);
                $before = $this->mails();
                ($c->get(SendWaitingConfirmationsTask::class))();
                self::assertSame($before + 3, $this->mails(), 'The admitted rows receive their mail when capacity returns.');
            }
        }
    }

    private function confirmationRace(): void
    {
        $c = self::getContainer();
        $manage = $c->get(ManageSubscribers::class);
        $real = $c->get(Subscribers::class);
        $factory = $c->get('app.limiter_lock_factory');
        self::assertInstanceOf(LockFactory::class, $factory);
        $hash = $c->get(NewsletterTokens::class)->confirmationHash(str_repeat('A', 22));

        foreach ([false, true] as $trashFirst) {
            $subscriber = $this->person(SubscriberStatus::Pending, $trashFirst ? '-trash-first' : '-confirm-first');
            $resource = 'newsletter-subscriber-' . $subscriber->id;
            $locks = self::createMock(LockFactory::class);
            $locks->expects(self::exactly(2))->method('createLock')->willReturnCallback(static function (string $key) use ($hash, $factory, $resource, $manage, $subscriber, $trashFirst): SharedLockInterface {
                self::assertContains($key, ['newsletter-confirm-' . $hash, $resource]);

                if ($key === $resource) {
                    self::assertFalse($factory->createLock('newsletter-confirm-' . $hash)->acquire(), 'Token lock precedes subscriber lock.');

                    if ($trashFirst) {
                        $manage->trash($subscriber->id, 'fixture');
                    }
                }

                return $factory->createLock($key);
            });
            $reads = 0;
            $subscribers = self::createMock(Subscribers::class);
            $subscribers->expects(self::exactly(2))->method('byConfirmHash')->willReturnCallback(static function (string $tokenHash) use ($real, $factory, $resource, &$reads): ?Subscriber {
                if (2 === ++$reads) {
                    self::assertFalse($factory->createLock($resource)->acquire(), 'The token is re-read under the subscriber lock.');
                }

                return $real->byConfirmHash($tokenHash);
            });
            $subscribers->expects($trashFirst ? self::never() : self::once())->method('save')->willReturnCallback(static function (Subscriber $row) use ($real, $factory, $resource): void {
                self::assertFalse($factory->createLock($resource)->acquire(), 'The write is under the same lock.');
                $real->save($row);
            });
            $confirm = new ConfirmSubscription($c->get(NewsletterBudgets::class), $c->get(NewsletterTokens::class), $subscribers, $c->get(ConsentRecords::class), $c->get(Transaction::class), $locks, $this->clock, $c->get(ListConsent::class), $c->get(NewsletterErasures::class));

            try {
                $confirm('confirmation-race', str_repeat('A', 22));
                self::assertFalse($trashFirst);
                $manage->trash($subscriber->id, 'fixture');
            } catch (Rejected $error) {
                self::assertTrue($trashFirst);
                self::assertSame(Rejection::LinkInvalid, $error->reason);
            }
            self::assertSame(['trash', $trashFirst ? 'pending' : 'confirmed'], self::db()->fetchNumeric('SELECT status, restoration_status FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
            $manage->restore($subscriber->id, 'fixture');
            self::assertSame($trashFirst ? 'pending' : 'confirmed', $real->byId($subscriber->id)?->status()->value);
            $probe = $factory->createLock($resource);
            self::assertTrue($probe->acquire(), 'Subscriber lock is released on both outcomes.');
            $probe->release();
        }
    }

    private function audiences(): void
    {
        $c = self::getContainer();
        $catalog = self::createStub(MailTestRecipientCatalog::class);
        $catalog->method('recipients')->willReturn(['trash-test@example.org']);
        $c->set(MailTestRecipientCatalog::class, $catalog);
        $tests = $c->get(TestCampaign::class);
        $addresses = $tests->recipients();
        self::assertNotEmpty($addresses);
        $now = $c->get(Clock::class)->now();
        $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $addresses[0], 'en', 'v1', $now);
        $subscriber->adoptConsent($now);
        $c->get(Subscribers::class)->save($subscriber);
        $em = $c->get(EntityManagerInterface::class);
        $em->persist(MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'newsletter', 't1927', 'visitor', $subscriber->email, [], $now, null, null));
        $em->flush();
        $audience = $c->get(CampaignAudience::class);
        self::assertSame(['en' => 1], $audience->perLocale(new CampaignTarget()));
        $c->get(ManageSubscribers::class)->trash($subscriber->id, 'fixture');
        self::assertSame([], $audience->perLocale(new CampaignTarget()));
        self::assertSame([], $audience->after('', 25, new CampaignTarget()));
        self::assertNotContains($subscriber->email, $tests->recipients());
        self::assertSame('newsletter_not_subscribed', $c->get(CampaignMailGuard::class)->refusal('newsletter', 't1927'));
        self::assertSame([], iterator_to_array($c->get(SubscriberDirectory::class)->all(new SubscriberFilter())));
        self::assertSame(0, $c->get(Subscribers::class)->count());
    }

    private function restoredRetention(): void
    {
        $c = self::getContainer();
        $now = $this->clock->now();
        $manage = $c->get(ManageSubscribers::class);
        $retention = $c->get(EraseSubscriber::class);
        $ids = [];

        foreach (['mailed', 'web', 'import'] as $kind) {
            $at = $now->modify('-100 days');
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $kind . '@example.org', 'en', 'v1', $at);

            if ('mailed' === $kind) {
                $subscriber->requestConsent(hash('sha256', $kind), 'en', 'v1', $at);
            }
            $c->get(Subscribers::class)->save($subscriber);
            $this->em?->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, 'newsletter', 'requested', 'v1', 'en', 'import' === $kind ? 'import' : 'form', $at));
            $ids[] = $subscriber->id;
        }
        $this->em?->flush();
        self::assertSame(3, $retention->trashPending());

        foreach ($ids as $id) {
            $manage->restore($id, 'fixture');
            self::assertEquals($now, $c->get(Subscribers::class)->byId($id)?->restoredAt());
            self::assertSame($now->format('Y-m-d H:i:s'), self::db()->fetchOne('SELECT restored_at FROM newsletter_subscriber WHERE id = ?', [$id]));
        }
        self::assertSame(0, $retention->trashPending(), 'Staff restore starts a new retention period.');

        foreach ([7, 14, 56] as $days) {
            $this->clock->advance($now->modify('+' . $days . ' days')->getTimestamp() - $this->clock->now()->getTimestamp());
            self::assertSame(0, $retention->trashPending(), 'The restored period includes its exact boundary.');
            $this->clock->advance(1);
            self::assertSame(1, $retention->trashPending(), 'The same 7/14/56-day lengths apply after restore.');
        }

        $subscriber = $this->person(SubscriberStatus::Pending);
        $manage->trash($subscriber->id, 'fixture');
        $manage->restore($subscriber->id, 'fixture');
        $manage->trash($subscriber->id, 'fixture');
        $this->clock->advance(86401);
        $client = $this->client ?? throw new \LogicException('Missing client.');
        self::assertSame(202, $this->signup($client, $this->signupPayload($subscriber->email, now: $this->clock->now()->getTimestamp()))->getStatusCode());
        $signedUp = $c->get(Subscribers::class)->byId($subscriber->id);
        self::assertInstanceOf(Subscriber::class, $signedUp);
        self::assertNull($signedUp->restoredAt());
        self::assertNull(self::db()->fetchOne('SELECT restored_at FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
        $this->clock->advance(Subscriber::PENDING_RETENTION);
        self::assertSame(0, $retention->trashPending(), 'A fresh confirmation mail starts the full period again.');
        $this->clock->advance(1);
        self::assertSame(1, $retention->trashPending());
    }

    private function unsubscribeInTrash(): void
    {
        $client = $this->client ?? throw new \LogicException('Missing client.');
        $c = self::getContainer();

        foreach (['json', 'one-click'] as $entry) {
            foreach ([SubscriberStatus::Pending, SubscriberStatus::Confirmed, SubscriberStatus::Unsubscribed, SubscriberStatus::Bounced, SubscriberStatus::Blocked] as $status) {
                $subscriber = $this->person($status, '-' . $entry);
                $c->get(ManageSubscribers::class)->trash($subscriber->id, 'fixture');
                $before = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]);
                $token = $c->get(NewsletterTokens::class)->unsubscribeToken($subscriber->id);
                $changes = \in_array($status, [SubscriberStatus::Pending, SubscriberStatus::Confirmed], true);

                for ($attempt = 0; $attempt < 2; ++$attempt) {
                    if ('json' === $entry) {
                        $response = $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $token]]);
                        self::assertSame([204, ''], [$response->getStatusCode(), $response->getContent(false)]);
                    } else {
                        $browser = $client->getKernelBrowser();
                        $browser->request('POST', '/newsletter/unsubscribe/' . $token, ['List-Unsubscribe' => 'One-Click'], [], ['CONTENT_TYPE' => 'application/x-www-form-urlencoded']);
                        self::assertSame([200, 'You are unsubscribed.'], [$browser->getResponse()->getStatusCode(), $browser->getResponse()->getContent()]);
                    }
                    self::assertSame(['trash', $changes ? 'unsubscribed' : $status->value], self::db()->fetchNumeric('SELECT status, restoration_status FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                    $withdrawals = self::db()->fetchAllAssociative("SELECT event, source, text_version, locale, occurred_at FROM newsletter_consent WHERE subscriber_id = ? AND event = 'withdrawn'", [$subscriber->id]);
                    self::assertSame($changes ? [['event' => 'withdrawn', 'source' => 'form', 'text_version' => 'v1', 'locale' => 'en', 'occurred_at' => $this->clock->now()->format('Y-m-d H:i:s')]] : [], $withdrawals);

                    if ($changes) {
                        self::assertSame($this->clock->now()->format('Y-m-d H:i:s'), self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                    } else {
                        self::assertSame($before, self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                    }
                }
                $c->get(ManageSubscribers::class)->restore($subscriber->id, 'fixture');
                self::assertSame($changes ? 'unsubscribed' : $status->value, self::db()->fetchOne('SELECT status FROM newsletter_subscriber WHERE id = ?', [$subscriber->id]));
                self::assertFalse($c->get(CampaignAudience::class)->isConfirmed($subscriber->id));
            }
        }
    }

    private function person(SubscriberStatus $status, string $suffix = '', string $age = '-2 days'): Subscriber
    {
        $c = self::getContainer();
        $at = $c->get(Clock::class)->now()->modify($age);
        $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $status->value . $suffix . '@example.org', 'en', 'v1', $at);
        $subscriber->requestConsent($c->get(NewsletterTokens::class)->confirmationHash(str_repeat('A', 22)) ?? throw new \LogicException('Invalid fixture token.'), 'en', 'v1', $at);

        if (SubscriberStatus::Confirmed === $status) {
            $subscriber->confirm($at);
        } elseif (SubscriberStatus::Unsubscribed === $status) {
            $subscriber->unsubscribe($at);
        } elseif (SubscriberStatus::Bounced === $status) {
            $subscriber->bounce();
        } elseif (SubscriberStatus::Blocked === $status) {
            $subscriber->block();
        }
        $c->get(Subscribers::class)->save($subscriber);
        $em = $c->get(EntityManagerInterface::class);
        $em->persist(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, 'newsletter', 'requested', 'v1', 'en', 'form', $at));
        $em->flush();

        return $subscriber;
    }

    /** @return array<string, int> */
    private function tableCounts(): array
    {
        $db = self::db();
        $counts = [];

        foreach ($this->tables as $table) {
            $counts[$table] = (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $db->quoteSingleIdentifier($table));
        }

        return $counts;
    }
}
