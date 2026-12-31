<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use ApiPlatform\Metadata\Get;
use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Identity\Application\PasswordResetRequests;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PasswordResetRequest;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\AggregateOutboxRows;
use App\Core\Mail\Application\ArchiveMailIntent;
use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailOutbox;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SentMailbox;
use App\Core\Mail\Application\SentMailboxFolders;
use App\Core\Mail\Application\SentMailboxResult;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailArchive;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\ArchiveMailIntentHandler;
use App\Core\Mail\Presentation\Api\MailOutboxProvider;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxRecipients;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MailWorker;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class MailOutboxTest extends ApiTestCase
{
    use StaffAccounts;
    use \App\Tests\Support\RecipientRouteMatrix;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testIndependentCampaignInspectionDoor(): void
    {
        $this->recipientRouteMatrix('outbox');
    }

    public function testRecipientReadSupportsALegacyCampaignBridgeWithoutInspection(): void
    {
        $bridge = new class() implements AggregateOutboxRows {
            public function rows(array $filter): array
            {
                return [];
            }
        };
        $id = Uuid::v7()->toRfc4122();
        $items = [['name' => null, 'address' => 'legacy@example.invalid']];
        $outbox = $this->createMock(MailOutbox::class);
        $outbox->expects(self::once())->method('recipients')->with($id, 1, 25)->willReturn(['items' => $items, 'total' => 1, 'page' => 1, 'pages' => 1]);
        $security = self::createStub(Security::class);
        $security->method('isGranted')->willReturn(true);
        $provider = new MailOutboxProvider($outbox, self::createStub(MailIntents::class), self::createStub(MailSnapshotStore::class), $security, campaigns: $bridge);

        $result = $provider->provide(new Get(class: MailOutboxRecipients::class), ['id' => $id]);

        self::assertInstanceOf(MailOutboxRecipients::class, $result);
        self::assertSame($items, $result->items);
        self::assertSame(1, $result->total);
    }

    public function testScopedListCountsAndDetailOmitOtherSourcesAndInternalAddresses(): void
    {
        $contact = $this->intent('contact-operator', 'office@example.invalid');
        $news = $this->intent('comment-notification', 'editor@example.invalid');
        $identity = $this->intent('invitation', 'denied-identity-canary@example.invalid');
        self::db()->update('mail_intent', ['status' => 'failed'], ['id' => $identity]);
        $admin = $this->client(Profile::Admin, 'admin@example.invalid');
        $all = $admin->request('GET', '/api/admin/outbox?page=1&limit=10');
        self::assertSame(200, $all->getStatusCode(), $all->getContent(false));
        self::assertSame(3, $all->toArray()['total']);
        self::assertSame('office@example.invalid', $admin->request('GET', '/api/admin/outbox/' . $contact)->toArray()['recipient']);
        self::assertSame(409, $admin->request('GET', '/api/admin/outbox/' . $identity . '/preview')->getStatusCode(), 'Token mail has no preview even for Admin.');

        $contactStaff = $this->client(Profile::Contact, 'contact@example.invalid');
        $page = $contactStaff->request('GET', '/api/admin/outbox?limit=10')->toArray();
        self::assertSame(1, $page['total']);
        self::assertSame(['contact' => ['contact-operator', 'contact-confirmation', 'contact-reply']], $page['kindGroups']);
        self::assertSame($contact, $page['items'][0]['id']);
        self::assertArrayNotHasKey('recipient', $page['items'][0]);
        self::assertArrayNotHasKey('accountId', $page['items'][0]);
        self::assertSame(0, $contactStaff->request('GET', '/api/admin/outbox?q=editor%40example.invalid')->toArray()['total']);
        self::assertSame(404, $contactStaff->request('GET', '/api/admin/outbox/' . $news)->getStatusCode());
        self::assertSame(403, $contactStaff->request('GET', '/api/admin/outbox/' . $contact . '/preview')->getStatusCode());

        $editor = $this->client(Profile::Editorial, 'editorial@example.invalid');
        $page = $editor->request('GET', '/api/admin/outbox')->toArray();
        self::assertSame(1, $page['total']);
        self::assertSame(['comments' => ['comment-notification']], $page['kindGroups']);
        self::assertSame($news, $page['items'][0]['id']);
        self::assertSame(404, $editor->request('GET', '/api/admin/outbox/' . $contact)->getStatusCode());
        $combined = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::signInAs($combined, self::staff('combined@example.invalid', profiles: [Profile::Contact, Profile::Editorial]));
        $combinedPage = $combined->request('GET', '/api/admin/outbox?limit=1&page=2')->toArray();
        self::assertSame([2, 2, 2], [$combinedPage['total'], $combinedPage['page'], $combinedPage['pages']]);
        self::assertArrayNotHasKey('recipient', $combinedPage['items'][0]);
        self::assertSame(200, $combined->request('GET', '/api/admin/outbox/' . $contact)->getStatusCode());
        self::assertSame(200, $combined->request('GET', '/api/admin/outbox/' . $news)->getStatusCode());

        foreach ([
            [[Profile::Admin], [$contact, $news, $identity], 1],
            [[Profile::Contact], [$contact], 0],
            [[Profile::Editorial], [$news], 0],
            [[Profile::Contact, Profile::Editorial], [$contact, $news], 0],
        ] as $index => [$profiles, $ids, $problems]) {
            $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
            self::signInAs($client, self::staff('scoped-paging-' . $index . '@example.invalid', profiles: $profiles));
            rsort($ids);
            $counts = ['all' => \count($ids), 'problems' => $problems, 'waiting' => \count($ids) - $problems, 'sent' => 0, 'copy' => 0];

            foreach ([1, 2] as $limit) {
                foreach ([1, 2, 4] as $number) {
                    $response = $client->request('GET', '/api/admin/outbox?limit=' . $limit . '&page=' . $number);
                    self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                    $body = $response->toArray();
                    self::assertSame([\count($ids), (int) ceil(\count($ids) / $limit), $counts], [$body['total'], $body['pages'], $body['counts']]);
                    self::assertSame(\array_slice($ids, ($number - 1) * $limit, $limit), array_column($body['items'], 'id'));

                    if (0 !== $index) {
                        foreach ($body['items'] as $row) {
                            foreach (['recipient', 'accountId', 'messageId', 'failureReason', 'delivery', 'timeline'] as $key) {
                                self::assertArrayNotHasKey($key, $row);
                            }
                        }
                        self::assertStringNotContainsString('denied-identity-canary@example.invalid', $response->getContent());
                    }
                }
            }
            $detail = $client->request('GET', '/api/admin/outbox/' . $identity);
            self::assertSame(0 === $index ? 200 : 404, $detail->getStatusCode());
            self::assertStringContainsString('no-store', $detail->getHeaders(false)['cache-control'][0]);

            if (0 !== $index) {
                self::assertStringNotContainsString('denied-identity-canary@example.invalid', $detail->getContent(false));
            }
        }
        $anonymous = self::createClient([], ['base_uri' => 'https://localhost'])->request('GET', '/api/admin/outbox');
        self::assertSame(401, $anonymous->getStatusCode());
        self::assertStringContainsString('no-store', $anonymous->getHeaders(false)['cache-control'][0]);
        self::assertArrayNotHasKey('counts', $anonymous->toArray(false));
    }

    public function testPagingAndFiltersAreAppliedBeforeCounts(): void
    {
        $this->intent('contact-operator', 'office@example.invalid');
        $this->intent('contact-confirmation', 'visitor@example.invalid');
        $admin = $this->client(Profile::Admin, 'filter-admin@example.invalid');
        $filtered = $admin->request('GET', '/api/admin/outbox?kind=contact-operator&limit=1&page=1')->toArray();
        self::assertSame([1, 1, 1], [$filtered['total'], $filtered['page'], $filtered['pages']]);
        self::assertSame('contact-operator', $filtered['items'][0]['kind']);
        self::assertSame(422, $admin->request('GET', '/api/admin/outbox?limit=1001')->getStatusCode());
        self::assertSame(422, $admin->request('GET', '/api/admin/outbox?q=' . rawurlencode("Bcc:\r\nx"))->getStatusCode());

        foreach (['page=0', 'page=100001', 'limit=0', 'limit=101'] as $query) {
            self::assertSame(422, $admin->request('GET', '/api/admin/outbox?' . $query)->getStatusCode());
        }
    }

    public function testSentResetSubjectIsListedWithoutRetainingTheSecretOrContent(): void
    {
        $userId = self::staff('reset-subject@example.invalid');
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $user = $container->get(Users::class)->byId($userId);
        self::assertInstanceOf(User::class, $user);
        $container->get(PasswordResetRequests::class)->add(PasswordResetRequest::issue(MailWorker::RECORD_ID, $user, hash('sha256', 'outbox-secret-canary'), $now->modify('+1 hour'), $now));
        MailWorker::settings($container);
        $message = MailWorker::queue($container, 'reset-subject@example.invalid', 'visitor', ['link' => $container->get(FieldSealer::class)->seal('https://example.invalid/admin/reset-password?token=outbox-secret-canary')], null, occasion: 'password-reset');
        $server = new RecordingTransport();
        MailWorker::handler($container, $server)($message);
        self::assertCount(1, $server->accepted);
        self::assertStringContainsString('outbox-secret-canary', $server->accepted[0]->toString());
        $saved = MailWorker::intent($container, $message);
        self::assertSame('accepted', $saved->status()->value);
        self::assertNull($saved->payload());
        self::assertNull($saved->snapshotPath());
        self::assertNull($saved->snapshotSha256());

        $admin = $this->client(Profile::Admin, 'subject-admin@example.invalid');

        foreach (['/api/admin/outbox?kind=password-reset', '/api/admin/outbox/' . $message->intentId] as $path) {
            $response = $admin->request('GET', $path);
            $data = $response->toArray();
            self::assertSame('Reset your password – Example Site', ($data['items'][0] ?? $data)['subject']);
            self::assertStringNotContainsString('outbox-secret-canary', $response->getContent());
        }
    }

    public function testCampaignsShareTheOrderedPageLimitAndTotalWithIndividualMail(): void
    {
        $older = $this->intent('contact-operator', 'office@example.invalid');
        $newer = $this->intent('contact-confirmation', 'visitor@example.invalid', createdAt: '2031-03-01 10:02:00');
        $campaigns = [];

        foreach (range(1, 51) as $index) {
            $at = new \DateTimeImmutable('2031-03-01 10:01:00');
            $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Outbox campaign', ['en' => ['subject' => 'Campaign subject', 'preheader' => '', 'body' => 'Body']], 'admin', $at);
            $campaign->schedule($at, 0, 'admin', $at);
            self::getContainer()->get(Campaigns::class)->save($campaign);
            $campaigns[] = $campaign->id;
        }
        rsort($campaigns);
        $this->intent('newsletter', 'subscriber@example.invalid');
        $notice = $this->intent('newsletter', 'subscriber@example.invalid', recordId: CampaignRecipient::refOf($campaigns[0], Uuid::v7()->toRfc4122()));
        $standalone = [];

        foreach (range(1, 118) as $index) {
            $standalone[] = $this->intent('contact-confirmation', 'volume-' . $index . '@example.invalid', createdAt: '2031-03-01 10:01:00');
        }
        $middle = [...$campaigns, ...$standalone];
        rsort($middle);
        $expectedIds = [$newer, ...$middle, $older];
        $expectedCounts = ['all' => 171, 'problems' => 0, 'waiting' => 171, 'sent' => 0, 'copy' => 0];
        $admin = $this->client(Profile::Admin, 'paging-admin@example.invalid');

        foreach ([25, 100] as $limit) {
            $seen = [];
            $pages = (int) ceil(171 / $limit);

            foreach (range(1, $pages) as $number) {
                $response = $admin->request('GET', '/api/admin/outbox?limit=' . $limit . '&page=' . $number);
                self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                $page = $response->toArray();
                self::assertSame([171, $number, $pages], [$page['total'], $page['page'], $page['pages']]);
                self::assertSame($expectedCounts, $page['counts']);
                self::assertSame(\array_slice($expectedIds, ($number - 1) * $limit, $limit), array_column($page['items'], 'id'));

                foreach ($page['items'] as $row) {
                    if ('newsletter' === $row['kind']) {
                        self::assertSame(['selected' => 0, 'queued' => $row['id'] === $campaigns[0] ? 1 : 0, 'sending' => 0, 'accepted' => 0, 'failed' => 0, 'suppressed' => 0, 'skipped' => 0, 'unknown' => 0], $row['aggregate']);
                    }
                }

                array_push($seen, ...array_column($page['items'], 'id'));
            }
            self::assertSame($expectedIds, $seen, 'Every standalone mail and each aggregate occurs exactly once, including equal timestamps.');
            self::assertCount(171, array_unique($seen));
        }
        $last = $admin->request('GET', '/api/admin/outbox?limit=1&page=171')->toArray();
        self::assertSame([$older], array_column($last['items'], 'id'));
        self::assertSame([171, 171, 171], [$last['total'], $last['page'], $last['pages']]);
        $newsletter = $admin->request('GET', '/api/admin/outbox?kind=newsletter&limit=50&page=2')->toArray();
        self::assertSame([51, 2, 2], [$newsletter['total'], $newsletter['page'], $newsletter['pages']]);
        self::assertSame([$campaigns[50]], array_column($newsletter['items'], 'id'));

        foreach (['', '&kind=newsletter'] as $filter) {
            $page = $admin->request('GET', '/api/admin/outbox?limit=5&page=100000' . $filter)->toArray();
            self::assertSame([], $page['items']);
            self::assertSame([100000, '' === $filter ? 35 : 11], [$page['page'], $page['pages']]);
            self::assertSame('' === $filter ? 171 : 51, $page['total']);
        }
        $contact = $this->client(Profile::Contact, 'paging-contact@example.invalid');
        self::assertSame(120, $contact->request('GET', '/api/admin/outbox')->toArray()['total']);
        self::assertSame(0, $contact->request('GET', '/api/admin/outbox?kind=newsletter')->toArray()['total']);
        self::db()->update('mail_intent', ['status' => 'accepted', 'transport_route' => 'sink'], ['id' => $notice]);
        self::db()->update('newsletter_campaign', ['status' => 'sent'], ['id' => $campaigns[0]]);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new MailEvent(Uuid::v7()->toRfc4122(), $notice, 'delivery', 'bounced', new \DateTimeImmutable()));
        $em->flush();
        $problems = $admin->request('GET', '/api/admin/outbox?kind=newsletter&view=problems')->toArray();
        self::assertSame(['all' => 51, 'problems' => 1, 'waiting' => 50, 'sent' => 0, 'copy' => 0], $problems['counts']);
        self::assertSame(1, $problems['total']);
        self::assertSame([$campaigns[0], 'sink', 'bounced', 1], [$problems['items'][0]['id'], $problems['items'][0]['route'], $problems['items'][0]['deliveryReport']['kind'], $problems['items'][0]['aggregate']['accepted']]);
    }

    public function testAnAccountWithoutOutboxPermissionsGets403WithoutData(): void
    {
        $id = $this->intent('contact-operator', 'private-canary@example.invalid');
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $catalog = self::createStub(PermissionCatalog::class);
        $actions = ['admin.access'];
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array {
            return $actions;
        });
        self::getContainer()->set(PermissionCatalog::class, $catalog);
        self::signInAs($client, self::staff('no-outbox@example.invalid', profiles: [Profile::Contact]));

        foreach ([['admin.access'], ['admin.access', 'mail.outbox.read'], ['admin.access', 'mail.outbox.manage']] as $actions) {
            foreach (['/api/admin/outbox?page=1&limit=1', '/api/admin/outbox?page=3&limit=50', '/api/admin/outbox/' . $id, '/api/admin/outbox/' . $id . '/recipients'] as $path) {
                $response = $client->request('GET', $path);
                self::assertSame(403, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
                self::assertStringNotContainsString('private-canary', $response->getContent(false));
                self::assertArrayNotHasKey('items', $response->toArray(false));
                self::assertArrayNotHasKey('total', $response->toArray(false));
                self::assertArrayNotHasKey('counts', $response->toArray(false));
            }
        }
    }

    public function testSearchTreatsPercentUnderscoreAndEscapeCharactersLiterally(): void
    {
        $plain = $this->intent('contact-operator', 'office@example.invalid', 'Sale 50% quote_now!');
        $this->intent('contact-confirmation', 'visitor@example.invalid', 'Sale 500 quoteXnow');
        $admin = $this->client(Profile::Admin, 'literal-admin@example.invalid');
        $find = static fn (string $q): array => array_column($admin->request('GET', '/api/admin/outbox?q=' . rawurlencode($q))->toArray()['items'], 'id');
        self::assertSame([$plain], $find('50% quote'), 'A percent sign is not a wildcard.');
        self::assertSame([$plain], $find('quote_now'), 'An underscore is not a single-character wildcard.');
        self::assertSame([$plain], $find('now!'), 'The escape character itself is literal.');
        self::assertCount(2, $find('sale 50'), 'Ordinary keyword searches still match.');
        self::assertSame([$plain], $find('%'), 'A lone percent sign only matches a subject that contains one.');
    }

    public function testContactReplyLinksToTheParentEnquiryAndAnUnavailableSourceHasNoLink(): void
    {
        $now = new \DateTimeImmutable('2031-03-01 10:00:00');
        $requestId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($requestId, 'Visitor', 'visitor@example.invalid', null, 'Hello', 'en', ContactRequestStatus::Read, 'ip', 'content-link', [], $now));
        $replyId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactReplies::class)->add(new ContactReply($replyId, $requestId, 'Re: Hello', 'Answer', $now));
        $reply = $this->intent('contact-reply', 'visitor@example.invalid', null, $replyId);
        $original = $this->intent('contact-operator', 'office@example.invalid', null, $requestId);
        $gone = $this->intent('contact-confirmation', 'gone@example.invalid', null, Uuid::v7()->toRfc4122());
        $admin = $this->client(Profile::Admin, 'link-admin@example.invalid');

        $detail = $admin->request('GET', '/api/admin/outbox/' . $reply)->toArray();
        self::assertSame($replyId, $detail['sourceId'], 'The original source record ID is preserved.');
        self::assertSame($requestId, $detail['sourceLinkId'], 'The link targets the parent enquiry.');
        self::assertSame($requestId, $admin->request('GET', '/api/admin/outbox/' . $original)->toArray()['sourceLinkId']);
        self::assertSame(200, $admin->request('GET', '/api/admin/contact-requests/' . $detail['sourceLinkId'])->getStatusCode(), 'Following the generated link reaches an existing enquiry.');
        $unavailable = $admin->request('GET', '/api/admin/outbox/' . $gone)->toArray();
        self::assertArrayNotHasKey('sourceLinkId', $unavailable, 'A deleted source has no link target.');
        $rows = array_column($admin->request('GET', '/api/admin/outbox')->toArray()['items'], 'sourceLinkId', 'id');
        self::assertSame([$requestId, $requestId, null], [$rows[$reply], $rows[$original], $rows[$gone]]);
    }

    public function testViewsCountAllScopedMatchesAndKeepDeliveryHistory(): void
    {
        $states = ['failed', 'unknown', 'queued', 'sending', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'cancelled'];
        $ids = [];

        foreach ($states as $index => $state) {
            $id = $this->intent('contact-operator', 'view-' . $index . '@example.invalid', 'View canary');
            $ids[] = $id;
            self::db()->update('mail_intent', ['status' => $state, 'transport_route' => 'sink'], ['id' => $id]);
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);

        foreach ([4 => 'failed', 5 => 'unknown', 0 => 'failed'] as $index => $state) {
            $intent = $em->find(MailIntent::class, $ids[$index]);
            self::assertInstanceOf(MailIntent::class, $intent);
            $archive = MailArchive::forAccepted($intent, new \DateTimeImmutable());
            $em->persist($archive);
            $em->flush();
            self::db()->update('mail_archive', ['status' => $state], ['id' => $ids[$index]]);
        }
        $at = self::getContainer()->get(Clock::class)->now()->modify('+1 minute');
        $events = [];

        foreach (range(1, 201) as $index) {
            $events[] = new MailEvent(Uuid::v7()->toRfc4122(), $ids[7], 'sending', 'accepted', $at);
        }

        foreach ([7 => 'bounced', 8 => 'policy', 9 => 'delayed'] as $index => $state) {
            $events[] = new MailEvent(Uuid::v7()->toRfc4122(), $ids[$index], 'delivery', $state, $at, '5.1.1');
        }

        foreach (array_reverse($events) as $event) {
            $em->persist($event);
        }
        $em->flush();
        $hidden = $this->intent('invitation', 'hidden@example.invalid', 'Hidden subject');
        self::db()->update('mail_intent', ['status' => 'failed'], ['id' => $hidden]);
        $admin = $this->client(Profile::Admin, 'views-admin@example.invalid');
        $expected = ['all' => 11, 'problems' => 5, 'waiting' => 2, 'sent' => 3, 'copy' => 2];
        $query = 'kind=contact-operator&q=View&from=2031-03-01&to=2031-03-01&limit=1';

        foreach ($expected as $view => $count) {
            $page = $admin->request('GET', '/api/admin/outbox?' . $query . '&view=' . $view)->toArray();
            self::assertSame($expected, $page['counts']);
            self::assertSame($count, $page['total']);
            self::assertCount(1, $page['items']);
        }
        self::assertSame(5, $admin->request('GET', '/api/admin/outbox?' . $query . '&sending=failed')->toArray()['total']);
        self::assertSame(422, $admin->request('GET', '/api/admin/outbox?view=invalid')->getStatusCode());
        $detail = $admin->request('GET', '/api/admin/outbox/' . $ids[7])->toArray();
        self::assertSame('sink', $detail['route']);
        self::assertSame(['kind' => 'bounced', 'at' => $at->format(DATE_ATOM)], $detail['deliveryReport']);
        self::assertCount(203, $detail['delivery'], 'No event is truncated, even repeated states at equal times.');
        self::assertSame(['queued', ...array_fill(0, 201, 'accepted'), 'bounced'], array_column($detail['delivery'], 'state'));
        $row = $admin->request('GET', '/api/admin/outbox?view=problems&limit=100')->toArray();
        $rows = array_column($row['items'], null, 'id');
        self::assertSame($detail['deliveryReport'], $rows[$ids[7]]['deliveryReport']);
        self::assertSame(BusinessMailKinds::filters(), $row['kinds']);
        self::assertSame(['newsletter_confirm', 'newsletter'], $row['kindGroups']['newsletter']);
        self::assertEqualsCanonicalizing($row['kinds'], array_merge(...array_values($row['kindGroups'])));

        foreach (['contact-assignment', 'password-reset-requests'] as $kind) {
            self::assertSame(200, $admin->request('GET', '/api/admin/outbox?kind=' . $kind)->getStatusCode());
        }
        $staff = $this->client(Profile::Contact, 'views-staff@example.invalid');

        foreach ([20, 50] as $limit) {
            $copy = $staff->request('GET', '/api/admin/outbox?view=copy&limit=' . $limit)->toArray();
            self::assertSame($expected, $copy['counts']);
            self::assertSame(2, $copy['total']);
            self::assertEqualsCanonicalizing([$ids[4], $ids[5]], array_column($copy['items'], 'id'));
            self::assertSame(['accepted', 'accepted'], array_column($copy['items'], 'sending'));
            self::assertEqualsCanonicalizing(['failed', 'unknown'], array_column($copy['items'], 'filing'));
        }
        self::assertSame($expected, $staff->request('GET', '/api/admin/outbox?view=problems')->toArray()['counts']);
        self::assertSame(0, $staff->request('GET', '/api/admin/outbox?q=hidden%40example.invalid')->toArray()['counts']['all']);
        self::assertSame(11, $staff->request('GET', '/api/admin/outbox?q=View')->toArray()['counts']['all']);
        self::assertSame(0, $staff->request('GET', '/api/admin/outbox?from=2031-03-02')->toArray()['counts']['all']);
    }

    public function testInternalRoutingCanariesAndProtectedEndpointMatrix(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $site = self::getContainer()->get(SiteRepository::class);
        $operator = $site->operator();
        self::assertInstanceOf(Operator::class, $operator);
        $canary = 'outbox-internal-canary-1462@example.invalid';
        OperatorEdit::apply($operator, ...['contactRecipients' => [$canary], 'systemRecipients' => [$canary], 'moderationRecipients' => [$canary]]);
        $site->saveOperator($operator);
        $id = $this->intent('contact-operator', $canary, 'Subject');
        self::db()->update('mail_intent', ['failure_reason' => 'SMTP refused ' . $canary], ['id' => $id]);
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        $admin = $this->client(Profile::Admin, 'canary-admin@example.invalid');

        foreach (['/api/admin/outbox', '/api/admin/outbox/' . $id] as $path) {
            $response = $admin->request('GET', $path);
            self::assertStringNotContainsString($canary, $response->getContent());
            $row = $response->toArray()['items'][0] ?? $response->toArray();
            self::assertSame('internal', $row['recipientRole']);
            self::assertArrayNotHasKey('recipient', $row);
        }
        self::assertSame(0, $admin->request('GET', '/api/admin/outbox?q=INTERNAL-canary-1462')->toArray()['total'], 'Internal address fragments must not become an admin oracle.');
        self::assertSame(1, $admin->request('GET', '/api/admin/outbox?q=Subject')->toArray()['total'], 'Internal notifications remain searchable by subject.');
        $error = $admin->request('POST', '/api/admin/outbox/' . $id . '/resend', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]]);
        self::assertSame(409, $error->getStatusCode());
        self::assertSame('source_gone', $error->toArray(false)['code']);
        self::assertStringNotContainsString($canary, $error->getContent(false));
        $staff = $this->client(Profile::Contact, 'canary-staff@example.invalid');

        foreach (['/api/admin/outbox', '/api/admin/outbox/' . $id] as $path) {
            $response = $staff->request('GET', $path);
            self::assertStringNotContainsString($canary, $response->getContent());
            $row = $response->toArray()['items'][0] ?? $response->toArray();

            foreach (['recipient', 'recipientName', 'recipientRole', 'failureReason', 'timeline', 'delivery', 'resendSource', 'sourceVersion', 'html', 'text', 'headers', 'accountId', 'messageId', 'snapshotSha256', 'folder', 'uid', 'uidValidity'] as $key) {
                self::assertArrayNotHasKey($key, $row, $key);
            }
        }
        self::assertSame(0, $staff->request('GET', '/api/admin/outbox?q=' . rawurlencode('internal-canary-1462'))->toArray()['total'], 'Recipient search must not become a staff oracle.');

        foreach (['preview', 'eml', 'resend', 'archive-retry'] as $suffix) {
            $mutation = \in_array($suffix, ['resend', 'archive-retry'], true);
            $response = $staff->request($mutation ? 'POST' : 'GET', '/api/admin/outbox/' . $id . '/' . $suffix, $mutation ? ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => 1]] : []);
            self::assertSame(403, $response->getStatusCode(), $suffix);
            self::assertStringNotContainsString($canary, $response->getContent(false));
        }
        self::assertSame($before, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $log = self::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
        self::assertFalse(is_file($log) && str_contains((string) file_get_contents($log), $canary), 'Routing canary must not enter error logs.');
    }

    #[TestWith(['archive-retry'])]
    #[TestWith(['archive-retr%79'])]
    public function testUncertainAppendCanBeRetriedAndRecoveredWithoutAnotherAppend(string $action): void
    {
        $admin = $this->client(Profile::Admin, 'uncertain-copy@example.invalid');
        $admin->disableReboot();
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.invalid', 'port' => 993, 'encryption' => 'tls', 'username' => 'imap', 'password' => null], $now, 'admin');
        $account->markVerified('imap');
        $container->get(MailAccounts::class)->save($account);
        $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'mail-account-test', Uuid::v7()->toRfc4122(), 'operator', 'recipient@example.invalid', ['sender' => ['copyMode' => 'imap', 'sentFolder' => 'Sent', 'imapVerified' => true, 'imapAccountId' => $account->id, 'imapAccountVersion' => 1, 'imapFingerprint' => $account->imapFingerprint()]], $now, null, null);
        $intent->claim('smtp-worker', $now, 60);
        $intent->prepare('snapshot/' . $intent->id, str_repeat('a', 64), str_repeat('b', 64), 10, '<uncertain@basic.invalid>', 'Test');
        $archive = MailArchive::forAccepted($intent, $now);
        $intent->accept($now);
        $em = $container->get(EntityManagerInterface::class);
        $em->persist($intent);
        $em->persist($archive);
        $em->flush();
        $snapshots = self::createStub(MailSnapshotStore::class);
        $snapshots->method('read')->willReturn('Immutable MIME');
        $snapshots->method('useForDelivery')->willReturnCallback(static fn (MailIntent $source, callable $deliver): mixed => $deliver('Immutable MIME'));
        $mailbox = self::createMock(SentMailbox::class);
        $mailbox->expects(self::exactly(2))->method('search')->with(self::anything(), 'Sent', '<uncertain@basic.invalid>')->willReturnOnConsecutiveCalls(new SentMailboxResult('absent'), new SentMailboxResult('found', 7, 42));
        $mailbox->expects(self::once())->method('append')->with(self::anything(), 'Sent', 'Immutable MIME', $intent->createdAt)->willReturn(new SentMailboxResult('uncertain'));
        $mailbox->expects(self::once())->method('verify')->willReturn(new SentMailboxFolders(['Sent'], 'Sent', null));
        $container->set(MailSnapshotStore::class, $snapshots);
        $container->set(SentMailbox::class, $mailbox);
        $handler = $container->get(ArchiveMailIntentHandler::class);
        $message = new ArchiveMailIntent($intent->id);
        $handler($message);
        self::assertSame('unknown', self::db()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame('append_uid_unknown', self::db()->fetchOne('SELECT failure_reason FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        $handler($message);
        $detail = $admin->request('GET', '/api/admin/outbox/' . $intent->id)->toArray();
        self::assertSame('unknown', $detail['filing']);
        $browser = $admin->getKernelBrowser();
        $browser->jsonRequest('POST', 'https://localhost/api/admin/outbox/' . $intent->id . '/' . $action, [], ['HTTP_ORIGIN' => 'http://localhost']);
        $retry = $browser->getResponse();
        self::assertSame(202, $retry->getStatusCode(), (string) $retry->getContent());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        $handler($message);
        self::assertSame('stored', self::db()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame(42, (int) self::db()->fetchOne('SELECT uid FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame(7, (int) self::db()->fetchOne('SELECT uid_validity FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT append_attempts FROM mail_archive WHERE id = ?', [$intent->id]));
        self::assertSame('accepted', self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$intent->id]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testCopyRetryOnlyQueuesTheExistingCopyAndPreviewRedactsRoutingAddresses(): void
    {
        $admin = $this->client(Profile::Admin, 'copy-admin@example.invalid');
        $admin->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $site = self::getContainer()->get(SiteRepository::class);
        $operator = $site->operator();
        self::assertInstanceOf(Operator::class, $operator);
        $canary = 'copy-routing-canary-1462@example.invalid';
        OperatorEdit::apply($operator, contactRecipients: [$canary]);
        $site->saveOperator($operator);
        $now = self::getContainer()->get(Clock::class)->now();
        $smtp = ['host' => 'smtp.example.invalid', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null];
        $imap = ['host' => 'imap.example.invalid', 'port' => 993, 'encryption' => 'tls', 'username' => 'imap', 'password' => null];
        $account = MailAccount::create('Mailbox', 'Sender', $smtp, $imap, $now, 'admin');
        $account->markVerified('imap');
        self::getContainer()->get(MailAccounts::class)->save($account);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $ids = [];

        foreach (['failed', 'failed', 'unknown', 'stored'] as $state) {
            $id = $this->intent('contact-operator', $canary, 'Stored subject');
            $ids[] = $id;
            $intent = $em->find(MailIntent::class, $id);
            self::assertInstanceOf(MailIntent::class, $intent);
            $em->persist(MailArchive::forAccepted($intent, $now));
            $em->flush();
            self::db()->update('mail_intent', ['status' => 'accepted'], ['id' => $id]);
            self::db()->update('mail_archive', ['status' => $state, 'account_id' => $account->id, 'imap_fingerprint' => $account->imapFingerprint(), 'folder' => 'Sent'], ['id' => $id]);
        }
        $id = $ids[0];
        $em->clear();
        $snapshots = self::createStub(MailSnapshotStore::class);
        $snapshots->method('preview')->willReturn(['subject' => $canary, 'html' => '<p>' . $canary . '</p>', 'text' => $canary, 'headers' => 'To: ' . $canary]);
        $snapshots->method('read')->willReturn('Immutable MIME');
        $mailbox = $this->createMock(SentMailbox::class);
        $mailbox->expects(self::exactly(3))->method('verify')->willReturn(new SentMailboxFolders(['Sent'], 'Sent', true));
        $mailbox->expects(self::never())->method('append');
        self::getContainer()->set(MailSnapshotStore::class, $snapshots);
        self::getContainer()->set(SentMailbox::class, $mailbox);
        $preview = $admin->request('GET', '/api/admin/outbox/' . $id . '/preview');
        self::assertSame(200, $preview->getStatusCode());
        self::assertStringNotContainsString($canary, $preview->getContent());
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        $adminId = self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', ['copy-admin@example.invalid']);
        self::assertIsString($adminId);
        self::signInAs($admin, self::staff('copy-reader@example.invalid', profiles: [Profile::Editorial]));

        foreach ([$ids[0], $ids[2]] as $selected) {
            self::assertSame(403, $admin->request('POST', '/api/admin/outbox/' . $selected . '/archive-retry', ['headers' => ['Origin' => 'http://localhost'], 'json' => []])->getStatusCode());
        }
        self::assertSame(['failed', 'failed', 'unknown', 'stored'], array_map(static fn (string $copy): mixed => self::db()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$copy]), $ids));
        self::signInAs($admin, $adminId);

        foreach ([$ids[0], $ids[2]] as $selected) {
            $copy = $admin->request('POST', '/api/admin/outbox/' . $selected . '/archive-retry', ['headers' => ['Origin' => 'http://localhost'], 'json' => []]);
            self::assertSame(202, $copy->getStatusCode(), $copy->getContent(false));
            self::assertSame($selected, $copy->toArray()['archiveId']);
        }
        self::assertSame(409, $admin->request('POST', '/api/admin/outbox/' . $ids[3] . '/archive-retry', ['headers' => ['Origin' => 'http://localhost'], 'json' => []])->getStatusCode());
        self::assertSame($before, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame('accepted', self::db()->fetchOne('SELECT status FROM mail_intent WHERE id = ?', [$id]));
        self::assertSame(['pending', 'failed', 'pending', 'stored'], array_map(static fn (string $copy): mixed => self::db()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$copy]), $ids));
        $log = self::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
        self::assertFalse(is_file($log) && str_contains((string) file_get_contents($log), $canary), 'Routing canary must not enter logs.');
    }

    public function testResendReadsCurrentSourceRejectsChangesAndDeduplicatesClicks(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $requestId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($requestId, 'Visitor', 'current@example.invalid', 'Current subject', 'Message', 'en', ContactRequestStatus::Read, 'ip', 'resend-current', [], $at));
        $replyId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactReplies::class)->add(new ContactReply($replyId, $requestId, 'Old subject', 'Answer', $at));
        $id = $this->intent('contact-reply', 'earlier@example.invalid', 'Old subject', $replyId);
        self::db()->update('mail_intent', ['role' => 'visitor'], ['id' => $id]);
        $admin = $this->client(Profile::Admin, 'resend-admin@example.invalid');
        $source = $admin->request('GET', '/api/admin/outbox/' . $id)->toArray()['resendSource'];
        self::assertSame('Re: Current subject', $source['subject']);
        self::assertSame('current@example.invalid', $source['recipient']);
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        self::db()->update('contact_request', ['email' => 'changed@example.invalid', 'subject' => 'Changed subject'], ['id' => $requestId]);
        $post = static fn (string $suffix, int $version): \Symfony\Contracts\HttpClient\ResponseInterface => $admin->request('POST', '/api/admin/outbox/' . $id . '/' . $suffix, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $version]]);
        $conflict = $post('resend', $source['version']);
        self::assertSame(409, $conflict->getStatusCode());
        self::assertSame('version_conflict', $conflict->toArray(false)['code']);
        self::assertSame($before, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $source = $admin->request('GET', '/api/admin/outbox/' . $id)->toArray()['resendSource'];
        self::assertSame(['Re: Changed subject', 'changed@example.invalid'], [$source['subject'], $source['recipient']]);
        $first = $post('resend', $source['version']);
        self::assertSame(202, $first->getStatusCode(), $first->getContent(false));
        $second = $post('resend', $source['version']);
        self::assertSame(202, $second->getStatusCode(), $second->getContent(false));
        self::assertSame($first->toArray()['intentId'], $second->toArray()['intentId']);
        self::assertSame($before + 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame('changed@example.invalid', self::db()->fetchOne('SELECT address FROM mail_intent WHERE resend_of = ?', [$id]));
        self::assertSame(409, $post('archive-retry', $source['version'])->getStatusCode());
        self::assertSame($before + 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'), 'Retrying a copy never creates an intent.');
        self::db()->delete('contact_reply', ['id' => $replyId]);
        $gone = $post('resend', $source['version']);
        self::assertSame([409, 'source_gone'], [$gone->getStatusCode(), $gone->toArray(false)['code']]);
        self::assertSame($before + 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testRecipientPagesAreBoundedPrivateAndRefusedWithoutTheAction(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Recipient campaign', ['en' => ['subject' => 'Recipients', 'preheader' => '', 'body' => 'Body']], 'admin', $at);
        $campaign->schedule($at, 101, 'admin', $at);
        self::getContainer()->get(Campaigns::class)->save($campaign);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $addresses = [];
        $names = $subscribers = [];

        foreach (range(1, 101) as $number) {
            $address = 'recipient-page-canary-' . $number . '@example.invalid';
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $address, 'en', 'v1', $at);
            $subscriber->changeName(0 === $number % 2 ? 'Recipient Name Canary ' . $number : null);
            $id = Uuid::v7()->toRfc4122();
            $em->persist($subscriber);
            $em->persist(new CampaignRecipient($id, $campaign->id, $subscriber->id, CampaignRecipient::refOf($campaign->id, $id), $at));
            $addresses[$id] = $address;
            $names[$id] = $subscriber->name();
            $subscribers[$id] = $subscriber->id;
        }
        $em->flush();
        ksort($addresses);
        ksort($names);
        ksort($subscribers);
        $path = '/api/admin/outbox/' . $campaign->id . '/recipients';
        $admin = $this->client(Profile::Admin, 'recipient-admin@example.invalid');
        $response = $admin->request('GET', $path . '?limit=50');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $first = $response->toArray();
        self::assertSame([101, 1, 3], [$first['total'], $first['page'], $first['pages']]);
        self::assertCount(50, $first['items']);
        $second = $admin->request('GET', $path . '?limit=50&page=2')->toArray();
        self::assertSame(array_values($addresses), array_column([...$first['items'], ...$second['items'], ...$admin->request('GET', $path . '?limit=50&page=3')->toArray()['items']], 'address'));
        self::assertSame(array_values($names), array_column([...$first['items'], ...$second['items'], ...$admin->request('GET', $path . '?limit=50&page=3')->toArray()['items']], 'name'));
        self::assertSame($admin->request('GET', $path . '?limit=50&page=3')->toArray(), $admin->request('GET', $path . '?limit=50&page=4')->toArray());
        self::assertCount(25, $admin->request('GET', $path)->toArray()['items']);
        $person = array_first($subscribers);

        foreach (['Updated Recipient Name Canary', null] as $name) {
            self::db()->update('newsletter_subscriber', ['name' => $name], ['id' => $person]);
            self::assertSame($name, $admin->request('GET', $path)->toArray()['items'][0]['name']);
        }
        self::db()->update('newsletter_subscriber', ['name' => 'Erased Recipient Name Canary'], ['id' => $person]);
        self::db()->delete('newsletter_subscriber', ['id' => $person]);
        $erased = $admin->request('GET', $path)->toArray()['items'][0];
        self::assertSame('anonymous', $erased['identity']);
        self::assertNull($erased['name']);
        self::assertArrayNotHasKey('address', $erased);

        foreach (['limit=51', 'limit=0', 'limit[]=1', 'page=0', 'page=100001'] as $query) {
            self::assertSame(422, $admin->request('GET', $path . '?' . $query)->getStatusCode());
        }

        foreach ([Profile::Contact, Profile::Editorial] as $profile) {
            $staff = $this->client($profile, $profile->value . '-recipients@example.invalid');
            $denied = $staff->request('GET', $path);
            self::assertSame(403, $denied->getStatusCode());
            self::assertArrayNotHasKey('items', $denied->toArray(false));
            self::assertStringNotContainsString('recipient-page-canary', $denied->getContent(false));
            self::assertStringNotContainsString('Recipient Name Canary', $denied->getContent(false));
        }
        self::assertSame(401, self::createClient([], ['base_uri' => 'https://localhost'])->request('GET', $path)->getStatusCode());
        $log = self::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
        self::assertFalse(is_file($log) && str_contains((string) file_get_contents($log), 'recipient-page-canary'), 'Recipients must not enter logs.');
    }

    public function testRecipientNamesMatchTheActualAddressAndInternalRecipientsStayRedacted(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $requestId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($requestId, 'Known Visitor', 'named@example.invalid', 'Hello', 'Message', 'en', ContactRequestStatus::Read, 'ip', 'recipient-name', [], $at));
        $named = $this->intent('contact-confirmation', 'named@example.invalid', recordId: $requestId);
        $other = $this->intent('contact-confirmation', 'earlier@example.invalid', recordId: $requestId);
        $admin = $this->client(Profile::Admin, 'names-admin@example.invalid');
        self::assertSame('Known Visitor', $admin->request('GET', '/api/admin/outbox/' . $named)->toArray()['recipientName']);
        $rows = array_column($admin->request('GET', '/api/admin/outbox')->toArray()['items'], null, 'id');
        self::assertSame('Known Visitor', $rows[$named]['recipientName']);
        $recipient = $admin->request('GET', '/api/admin/outbox/' . $named . '/recipients')->toArray()['items'][0];
        self::assertSame(['name' => 'Known Visitor', 'address' => 'named@example.invalid'], $recipient);
        $unknown = $admin->request('GET', '/api/admin/outbox/' . $other . '/recipients')->toArray()['items'][0];
        self::assertNull($unknown['name']);
        self::assertSame('earlier@example.invalid', $unknown['address']);
        self::assertSame([], $admin->request('GET', '/api/admin/outbox/' . $named . '/recipients?page=2')->toArray()['items']);
        $staff = $this->client(Profile::Contact, 'name-status-staff@example.invalid');
        self::assertStringNotContainsString('Known Visitor', $staff->request('GET', '/api/admin/outbox')->getContent());
        self::assertArrayNotHasKey('recipientName', $staff->request('GET', '/api/admin/outbox/' . $named)->toArray());
        self::assertSame(404, $admin->request('GET', '/api/admin/outbox/' . Uuid::v7()->toRfc4122() . '/recipients')->getStatusCode());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $site = self::getContainer()->get(SiteRepository::class);
        $operator = $site->operator();
        self::assertInstanceOf(Operator::class, $operator);
        $canary = 'recipient-internal-canary@example.invalid';
        OperatorEdit::apply($operator, contactRecipients: [$canary]);
        $site->saveOperator($operator);
        $internal = $this->intent('contact-operator', $canary);
        $response = $admin->request('GET', '/api/admin/outbox/' . $internal . '/recipients');
        self::assertSame('internal', $response->toArray()['items'][0]['recipientRole']);
        self::assertStringNotContainsString($canary, $response->getContent());
        self::assertArrayNotHasKey('address', $response->toArray()['items'][0]);
        $erased = $this->intent('contact-confirmation', 'anonymized:erased');
        self::assertSame([], $admin->request('GET', '/api/admin/outbox/' . $erased . '/recipients')->toArray()['items']);
    }

    public function testKnownStaffNamesSurvivePayloadDisposalAndAreErasedWithTheMail(): void
    {
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $record = Uuid::v7()->toRfc4122();
        $intent = MailIntent::queue('invitation', $record, 'staff', 'named-staff@example.invalid', ['request' => ['fields' => ['recipientName' => 'Known Staff']]], $at);
        $intent->claim('test-worker', $at, 300);
        $intent->accept($at);
        self::getContainer()->get(MailIntents::class)->add($intent);
        $admin = $this->client(Profile::Admin, 'staff-names-admin@example.invalid');
        self::assertSame('Known Staff', $admin->request('GET', '/api/admin/outbox/' . $intent->id)->toArray()['recipientName']);
        self::assertNull(self::db()->fetchOne('SELECT payload FROM mail_intent WHERE id = ?', [$intent->id]));
        $container = self::getContainer();
        $container->get(Transaction::class)->run(fn () => $container->get(ForgetMailRecords::class)->forget('invitation', [$record]));
        self::assertNull(self::db()->fetchOne('SELECT recipient_name FROM mail_intent WHERE id = ?', [$intent->id]));
        self::assertStringNotContainsString('Known Staff', $admin->request('GET', '/api/admin/outbox/' . $intent->id . '/recipients')->getContent());
    }

    private function client(Profile $profile, string $email): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }

    private function intent(string $occasion, string $address, ?string $subject = null, ?string $recordId = null, string $createdAt = '2031-03-01 10:00:00'): string
    {
        $id = Uuid::v7()->toRfc4122();
        $intent = MailIntent::queueWithId($id, $occasion, $recordId ?? Uuid::v7()->toRfc4122(), 'operator', $address, [], new \DateTimeImmutable($createdAt), null, null);
        self::getContainer()->get(MailIntents::class)->add($intent);

        if (null !== $subject) {
            $intent->claim('test-worker', new \DateTimeImmutable('2031-03-01 10:00:00'), 300);
            $intent->prepare('snapshot/' . $id, str_repeat('a', 64), str_repeat('b', 64), 10, '<' . $id . '@example.invalid>', $subject);
            self::getContainer()->get(EntityManagerInterface::class)->flush();
        }

        return $id;
    }
}
