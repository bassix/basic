<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactReplyGuard;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Messenger\SendMailIntentHandler;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class ContactRepliesTest extends ApiTestCase
{
    use StaffAccounts;
    private const string MESSAGE = "An edited answer <script>canary</script>\n\n> Customer's full message.";
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testActivityOrdersByUnreadThenLatestReplyWithMissingTimesLastThenReceiptAndId(): void
    {
        $client = $this->client(Profile::Contact);
        $requests = self::getContainer()->get(ContactRequests::class);
        $requestId = static fn (int $key): string => '019b0000-0000-7000-8000-00000000000' . $key;

        // Insert in reverse ID order within each tie. The newest update is a warning, not an unread reply.
        foreach ([[2, 1, null], [1, 1, null], [3, 2, null], [5, 1, 4], [4, 1, 4], [6, 2, 4], [7, 1, 5]] as [$key, $day, $reply]) {
            $id = $requestId($key);
            $request = new ContactRequest(
                $id,
                'Example Visitor',
                'activity-order@example.invalid',
                null,
                'Ordering test',
                'en',
                ContactRequestStatus::New,
                str_repeat('a', 64),
                hash('sha256', $id),
                [],
                new \DateTimeImmutable("2026-12-0{$day}T08:30:00Z"),
            );

            if (null !== $reply) {
                $request->markReply(new \DateTimeImmutable("2026-12-0{$reply}T08:30:00Z"), 7 === $key);
            }
            $requests->add($request);
        }

        $url = '/api/admin/contact-requests?status=activity&search=activity-order';
        $expected = array_map($requestId, [6, 4, 5, 7, 3, 1, 2]);

        foreach (['', '&sort=name&direction=asc'] as $sort) {
            $items = $client->request('GET', $url . $sort)->toArray()['items'];
            self::assertSame($expected, array_column($items, 'id'));
        }
    }

    public function testHourOfMailboxFailuresDoesNotCountAsLostReplies(): void
    {
        $client = $this->client(Profile::Admin);
        $cursors = self::getContainer()->get(\App\Core\Contact\Application\ContactImportCursors::class);

        $key = str_repeat('b', 64);
        $at = new \DateTimeImmutable('2031-01-01T10:00:00Z');
        $container = self::getContainer();
        $mailbox = self::createStub(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn($key);
        $minute = new class() {
            public int $value = 0;
        };
        $mailbox->method('read')->willReturnCallback(static fn (): ?\App\Core\Mail\Application\InboundBatch => match ($minute->value) {
            60      => new \App\Core\Mail\Application\InboundBatch($key, null, 1, [], 99, false, false),
            62      => null,
            default => throw new \RuntimeException('Disconnected'),
        });
        $clock = self::createStub(\App\Core\Shared\Application\Clock::class);
        $clock->method('now')->willReturnCallback(static fn (): \DateTimeImmutable => $at->modify("+{$minute->value} minutes"));
        $importer = new \App\Core\Contact\Application\ImportContactReplies($mailbox, self::createStub(\App\Core\Contact\Application\ReplyReferences::class), $container->get(ContactRequests::class), $container->get(ContactReplies::class), $cursors, $container->get(\App\Core\Shared\Application\Transaction::class), $clock, new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $container->get(\App\Core\Site\Application\MailRoutingReader::class), $container->get(\App\Core\Contact\Application\ContactStaffDirectory::class));
        $state = static fn (): string => \App\Core\Contact\Presentation\Api\Resource\ContactImportStatus::of($cursors->get($key), $cursors->totals(), true, $clock->now(), [], 1)->state;

        self::assertSame('starting', $state());
        $provider = new \App\Core\Contact\Presentation\Api\ContactImportStatusProvider($cursors, $mailbox, $clock, new \Symfony\Component\Cache\Adapter\ArrayAdapter());
        $operation = new \ApiPlatform\Metadata\Get();
        self::assertSame('starting', $provider->provide($operation)->state);
        $minute->value = 6;
        self::assertSame('stopped', $provider->provide($operation)->state);
        $minute->value = 0;

        for (; $minute->value <= 62; ++$minute->value) {
            try {
                $cursor = $importer->run();
                self::assertContains($minute->value, [60, 62]);
                self::assertSame(60 === $minute->value ? 99 : null, $cursor?->lastUid);
            } catch (\RuntimeException $error) {
                self::assertSame('Disconnected', $error->getMessage());
            }
            self::assertSame( $minute->value >= 60 ? 'ok' : ($minute->value > 5 ? 'away' : 'catching_up'), $state());
        }
        self::assertSame(99, $cursors->get($key)?->lastUid);
        $cursors->save(new \App\Core\Contact\Application\ContactImportCursor($key, 1, 99, 0, 0, 0, $at));
        self::assertSame('stopped', $state());
        $cursors->save(new \App\Core\Contact\Application\ContactImportCursor($key, 1, 99, 0, 0, 0, $clock->now(), historyEnd: 99));
        self::assertSame('recovering', $state());
        $cursors->recordFailure($key, $clock->now(), true);
        self::assertSame('recovery_failed', $state());
        self::assertSame(0, $cursors->get($key)?->historyUid);
        self::assertSame(0, $cursors->totals()['failed']);
        $status = $client->request('GET', '/api/admin/contact-import-status')->toArray();
        self::assertSame('off', $status['state']);
        self::assertFalse($status['mailboxUnavailable']);
        self::assertArrayNotHasKey('lastCheckedAt', $status);
    }

    public function testSavingAPrefixKeepsSeparateLiveAndRecoveryAttempts(): void
    {
        $container = self::getContainer();
        $key = str_repeat('b', 64);
        $cursors = $container->get(\App\Core\Contact\Application\ContactImportCursors::class);
        $cursors->save(new \App\Core\Contact\Application\ContactImportCursor($key, 1, 100, 0, 0, 0, new \DateTimeImmutable(), historyEnd: 100));
        $mailbox = self::createStub(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn($key);
        $mailbox->method('read')->willReturnCallback(static function (int $validity, int $after, int $limit, \App\Core\Shared\Application\InboundScan $scan) use ($key): \App\Core\Mail\Application\InboundBatch {
            $uid = null === $scan->through ? 102 : 5;
            $attempt = null === $scan->pending ? 1 : 2;
            ($scan->checkpoint)("1:$uid:$attempt");

            return new \App\Core\Mail\Application\InboundBatch($key, null, $validity, [], $uid - 1, true, false);
        });
        $importer = new \App\Core\Contact\Application\ImportContactReplies($mailbox, $container->get(\App\Core\Contact\Application\ReplyReferences::class), $container->get(ContactRequests::class), $container->get(ContactReplies::class), $cursors, $container->get(\App\Core\Shared\Application\Transaction::class), $container->get(\App\Core\Shared\Application\Clock::class), new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $container->get(\App\Core\Site\Application\MailRoutingReader::class), $container->get(\App\Core\Contact\Application\ContactStaffDirectory::class));

        foreach ([1, 2] as $attempt) {
            $importer->run();
            $cursor = $cursors->get($key);
            self::assertSame([101, 4, "1:102:$attempt", "1:5:$attempt"], [$cursor?->lastUid, $cursor?->historyUid, $cursor?->pending, $cursor?->historyPending]);
        }
    }

    public function testRetainedReferenceLiveBeforeRecoveryAndAcknowledgement(): void
    {
        $client = $this->client(Profile::Contact);
        $id = $this->contact();
        $result = $this->post($client, $id, '/replies', ['id' => Uuid::v7()->toRfc4122(), 'message' => self::MESSAGE]);
        self::assertSame(202, $result->getStatusCode());
        $container = self::getContainer();
        $container->get(SwitchableTransportFactory::class)->use(new RecordingTransport());
        $container->get(SendMailIntentHandler::class)(new SendMailIntent($this->intent()->id));
        $reference = self::db()->fetchOne('SELECT message_id FROM mail_intent');
        self::assertIsString($reference);
        self::db()->executeStatement("UPDATE mail_intent SET snapshot_path = NULL, snapshot_sha256 = NULL, snapshot_sidecar_sha256 = NULL, snapshot_size = NULL, content_pruned_at = '2030-01-01 00:00:00'");
        $container->get(EntityManagerInterface::class)->clear();

        $key = str_repeat('b', 64);
        $other = str_repeat('e', 64);
        $at = new \DateTimeImmutable('2031-02-01T10:00:00Z');
        $cursors = $container->get(\App\Core\Contact\Application\ContactImportCursors::class);
        $cursors->save(new \App\Core\Contact\Application\ContactImportCursor($key, 1, 100, 0, 0, 0, $at, historyEnd: 100));
        $mailbox = $this->createMock(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn($key, $other);
        $new = new \App\Core\Mail\Application\InboundMessage(101, '<fresh@example.invalid>', $reference, [], 'visitor@example.invalid', ['team@example.invalid'], $at, 'New', false, 80, automatic: true);
        $old = new \App\Core\Mail\Application\InboundMessage(5, null, $reference, [], 'visitor@example.invalid', ['team@example.invalid'], $at->modify('-1 day'), 'Old', false, 300000);
        $wrong = static fn (int $uid): \App\Core\Mail\Application\InboundMessage => new \App\Core\Mail\Application\InboundMessage($uid, null, $reference, [], 'other@example.invalid', ['team@example.invalid'], $at, 'Foreign', false, 300000);
        $missing = new \App\Core\Mail\Application\InboundMessage(99, null, null, [], null, [], $at, '', false, 0, textState: 'unreadable', fault: true);
        $fault = new \App\Core\Mail\Application\InboundMessage(102, null, null, [], null, [], $at, '', false, 80, fault: true);
        $calls = [];
        $deadlines = [];
        $mailbox->expects(self::exactly(4))->method('read')->willReturnCallback(static function (?int $validity, int $after, int $limit, \App\Core\Shared\Application\InboundScan $scan) use (&$calls, &$deadlines, $key, $other, $new, $old, $wrong, $fault, $missing): \App\Core\Mail\Application\InboundBatch {
            $deadlines[] = $scan->deadline;
            $calls[] = [$validity, $after, $limit, $scan->through];

            return match (\count($calls)) {
                1       => new \App\Core\Mail\Application\InboundBatch($key, 'team@example.invalid', 1, [$new, $fault, $wrong(103), $wrong(104)], 104, false, false),
                2       => new \App\Core\Mail\Application\InboundBatch($key, 'team@example.invalid', 1, [$old, $wrong(6), $missing], 100, false, false),
                3       => new \App\Core\Mail\Application\InboundBatch($other, 'team@example.invalid', 2, [], 101, false, true),
                default => new \App\Core\Mail\Application\InboundBatch($other, 'team@example.invalid', 2, [$old, $wrong(6), $new], 101, false, false),
            };
        });
        $importer = new \App\Core\Contact\Application\ImportContactReplies($mailbox, $container->get(\App\Core\Contact\Application\ReplyReferences::class), $container->get(ContactRequests::class), $container->get(ContactReplies::class), $cursors, $container->get(\App\Core\Shared\Application\Transaction::class), $container->get(\App\Core\Shared\Application\Clock::class), new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $container->get(\App\Core\Site\Application\MailRoutingReader::class), $container->get(\App\Core\Contact\Application\ContactStaffDirectory::class));
        $cursor = $importer->run();
        self::assertSame([104, 100], [$cursor?->lastUid, $cursor?->historyUid]);
        self::assertSame($deadlines[0], $deadlines[1]);
        self::assertSame([[1, 100, 50, null], [1, 0, 50, 100]], $calls);
        self::assertSame(['imported' => 2, 'unmatched' => 1, 'failed' => 1], $cursors->totals());
        self::assertSame(1, $this->rows('mail_intent'));
        $status = $client->request('GET', '/api/admin/contact-import-status')->toArray();
        self::assertSame([$id], $status['requestIds']);
        $detail = $client->request('GET', $this->path($id, ''))->toArray();
        self::assertTrue($detail['unreadReply']);
        self::assertTrue($detail['replyWarning']);
        $thread = $client->request('GET', $this->path($id, '/conversation'))->toArray();
        self::assertSame(['Old', 'New'], array_values(array_intersect(array_column($thread['items'], 'message'), ['Old', 'New'])));
        $answers = array_column($thread['items'], null, 'message');
        self::assertSame([$detail['replyUpdatedAt']], array_column($thread['items'], 'replyUpdatedAt'));
        self::assertSame($detail['replyUpdatedAt'], $answers['Old']['replyUpdatedAt']);
        self::assertTrue($answers['New']['automatic']);
        self::assertFalse($answers['Old']['automatic']);
        $patch = fn (array $body): ResponseInterface => $client->request('PATCH', $this->path($id, ''), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'], 'json' => $body]);
        self::assertTrue($patch(['status' => 'done'])->toArray()['unreadReply']);
        $stale = $patch(['status' => 'read', 'openedFrom' => 'read', 'seenAt' => $detail['replyUpdatedAt']])->toArray();
        self::assertSame('done', $stale['status']);
        self::assertTrue($stale['unreadReply']);
        self::assertTrue($stale['replyWarning']);
        $activity = static fn (): array => $client->request('GET', '/api/admin/contact-requests?status=activity&limit=5')->toArray()['items'];
        self::assertSame($id, $activity()[0]['id']);
        self::assertSame([$id], $client->request('GET', '/api/admin/contact-import-status?sort=subject&direction=asc')->toArray()['requestIds']);
        self::assertSame(422, $client->request('GET', '/api/admin/contact-import-status?sort=invalid')->getStatusCode());
        self::assertTrue($patch(['seenAt' => '2000-01-01T00:00:00.000000Z', 'status' => 'done'])->toArray()['replyWarning']);
        self::assertSame(422, $patch(['status' => 'read', 'seenAt' => ['bad']])->getStatusCode());
        self::assertFalse($patch(['status' => 'read', 'seenAt' => $detail['replyUpdatedAt']])->toArray()['unreadReply']);
        self::assertNotContains($id, array_column($activity(), 'id'));
        self::assertSame(0, $client->request('GET', '/api/admin/contact-import-status')->toArray()['unmatchedCount']);
        $changed = $importer->run();
        self::assertSame([0, 101, 101], [$changed?->importedCount, $changed?->lastUid, $changed?->historyUid]);
        self::assertSame([[null, 0, 50, null], [2, 0, 50, 101]], array_slice($calls, 2));
        self::assertSame(0, $cursors->totals()['unmatched']);
        self::assertSame(2, $cursors->totals()['imported']);
    }

    public function testSecondInterruptedReadAndAmbiguousReferencesReachTheTeam(): void
    {
        $client = $this->client(Profile::Contact);
        $first = $this->contact();
        $second = $this->contact();
        $container = self::getContainer();
        $at = new \DateTimeImmutable('2031-02-01T10:00:00Z');
        $key = str_repeat('d', 64);
        $cursors = $container->get(\App\Core\Contact\Application\ContactImportCursors::class);
        $cursors->save(new \App\Core\Contact\Application\ContactImportCursor($key, 9, 6, 0, 0, 0, $at, pending: '9:7:2'));
        $references = self::createStub(\App\Core\Contact\Application\ReplyReferences::class);
        $references->method('byMessageId')->willReturnCallback(static fn (string $reference): ?\App\Core\Mail\Application\AcceptedMailReference => match ($reference) {
            '<one>' => new \App\Core\Mail\Application\AcceptedMailReference('contact-confirmation', $first, 'visitor@example.invalid', 'visitor', $at, ['team@example.invalid']),
            '<two>' => new \App\Core\Mail\Application\AcceptedMailReference('contact-confirmation', $second, 'visitor@example.invalid', 'visitor', $at, ['team@example.invalid']),
            default => null,
        });
        $mailbox = self::createStub(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn($key);
        $mailbox->method('read')->willReturnCallback(static function (?int $validity, int $after, int $limit, \App\Core\Shared\Application\InboundScan $scan) use ($key, $at): \App\Core\Mail\Application\InboundBatch {
            self::assertSame([9, 6, 50, '9:7:2'], [$validity, $after, $limit, $scan->pending]);
            $header = new \App\Core\Mail\Application\InboundMessage(7, '<a>', null, [...array_fill(0, 17, '<unknown>'), '<one>'], 'visitor@example.invalid', ['team@example.invalid'], $at, '', false, 300000, textState: 'unreadable');
            $both = new \App\Core\Mail\Application\InboundMessage(8, '<b>', '<one>', ['<two>'], 'visitor@example.invalid', ['team@example.invalid'], $at, '', false, 10);
            self::assertTrue(($scan->matches)($header, null));
            self::assertFalse(($scan->matches)($both, null));

            return new \App\Core\Mail\Application\InboundBatch($key, null, 9, [$header, $both], 8, false, false);
        });
        $importer = new \App\Core\Contact\Application\ImportContactReplies($mailbox, $references, $container->get(ContactRequests::class), $container->get(ContactReplies::class), $cursors, $container->get(\App\Core\Shared\Application\Transaction::class), $container->get(\App\Core\Shared\Application\Clock::class), new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $container->get(\App\Core\Site\Application\MailRoutingReader::class), $container->get(\App\Core\Contact\Application\ContactStaffDirectory::class));
        self::assertSame(1, $importer->run()?->importedCount);
        self::assertNull($cursors->get($key)?->pending);
        self::assertEqualsCanonicalizing([$first, $second], $client->request('GET', '/api/admin/contact-import-status')->toArray()['requestIds']);
        $items = $client->request('GET', $this->path($first, '/conversation'))->toArray()['items'];
        self::assertSame(['unreadable'], array_column($items, 'textState'));
        self::assertSame([], $client->request('GET', $this->path($second, '/conversation'))->toArray()['items']);
    }

    #[TestWith(['spam'])]
    #[TestWith(['trash'])]
    public function testWarningsOnlyCountInboxRequests(string $action): void
    {
        $client = $this->client(Profile::Contact);
        $id = $this->contact();
        self::db()->update('contact_request', ['reply_warning' => true], ['id' => $id], ['reply_warning' => \Doctrine\DBAL\ParameterType::BOOLEAN]);
        $status = static fn (): array => $client->request('GET', '/api/admin/contact-import-status')->toArray();
        self::assertSame([$id], $status()['requestIds']);

        if ('trash' === $action) {
            self::assertSame(403, $this->post($client, $id, '/trash', [])->getStatusCode());
            self::assertSame([$id], $status()['requestIds']);
            self::signInAs($client, self::staff('trash-admin@example.invalid', profiles: [Profile::Admin]));
        }
        self::assertSame(200, $this->post($client, $id, '/' . $action, [])->getStatusCode());
        self::assertSame([], $status()['requestIds']);
        self::assertSame(0, $status()['unmatchedCount']);
    }

    public function testIncomingReplyAppearsInTheSameConversationWithReportedSenderAndNoMailIntent(): void
    {
        $client = $this->client(Profile::Contact);
        $contact = $this->contact();
        $id = Uuid::v7()->toRfc4122();
        $at = new \DateTimeImmutable('2031-03-02 12:00:00+00:00');
        self::getContainer()->get(ContactReplies::class)->add(ContactReply::incoming($id, $contact, "Plain answer\n> Original", 'visitor@example.invalid', str_repeat('a', 64), 12, 45, hash('sha256', '<in@example.invalid>'), true, $at));
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        $response = $client->request('GET', $this->path($contact, '/replies'));
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0] ?? '');
        $entry = $response->toArray()['items'][0];
        self::assertSame([$id, 'incoming', 'received', 'visitor@example.invalid', true, "Plain answer\n> Original", null], [$entry['id'], $entry['direction'], $entry['status'], $entry['reportedFrom'], $entry['attachmentPresent'], $entry['message'], $entry['author']]);
        self::assertSame(0, $this->rows('mail_intent'));
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function testPreviewQueuesNothingAndDeliveryMatchesTheEditedContentExactly(bool $active): void
    {
        $client = $this->client(Profile::Contact);
        $contact = $this->contact();
        $body = ['id' => Uuid::v7()->toRfc4122(), 'message' => self::MESSAGE, 'quote' => false];
        $preview = $this->post($client, $contact, '/reply-preview', $body);
        self::assertSame(200, $preview->getStatusCode());
        self::assertStringContainsString('no-store', $preview->getHeaders()['cache-control'][0]);
        $rendered = $preview->toArray();
        self::assertStringContainsString('&lt;script&gt;canary&lt;/script&gt;', $rendered['html']);
        self::assertStringNotContainsString('<script>', $rendered['html']);
        self::assertStringContainsString(self::MESSAGE, $rendered['text']);
        self::assertSame(0, $this->rows('contact_reply'));
        self::assertSame(0, $this->rows('mail_intent'));

        $response = $this->post($client, $contact, '/replies', $body);
        self::assertSame(202, $response->getStatusCode());
        self::assertSame(self::MESSAGE, $response->toArray()['message']);
        self::assertSame('queued', $response->toArray()['status']);
        $actorId = self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', ['reply-operator@example.invalid']);
        self::assertSame($actorId, $response->toArray()['author']['id']);
        $intent = $this->intent();
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($intent);
        self::assertSame('visitor@example.invalid', $mail->email->getTo()[0]->getAddress());
        self::assertSame([], $mail->email->getBcc());
        self::assertSame([], $mail->email->getCc());
        self::assertStringNotContainsString("\r\n", (string) $mail->email->getSubject());
        self::assertSame($rendered['subject'], $mail->email->getSubject());
        self::assertSame($rendered['text'], $mail->email->getTextBody());
        self::assertSame($rendered['html'], $mail->email->getHtmlBody());
        self::assertSame(1, substr_count((string) $mail->email->getTextBody(), 'Customer\'s full message.'));
        self::assertStringNotContainsString('The unedited original', (string) $mail->email->getTextBody());
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        $modules = self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class);
        $modules->save('contact', $active);
        self::getContainer()->get(SendMailIntentHandler::class)(new SendMailIntent($intent->id));
        self::assertCount(1, $transport->accepted);
        $sent = self::getContainer()->get(MailIntents::class)->get($intent->id);
        self::assertInstanceOf(MailIntent::class, $sent);
        $snapshots = self::getContainer()->get(MailSnapshotStore::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshots);
        self::assertSame($snapshots->read($sent), $transport->accepted[0]->toString());
        $storedPreview = $snapshots->preview($sent);
        self::assertSame($rendered['subject'], $storedPreview['subject']);
        self::assertSame($rendered['text'], $storedPreview['text']);
        self::assertSame($rendered['html'], $storedPreview['html']);
        $modules->save('contact', true);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $page = $client->request('GET', $this->path($contact, '/replies'))->toArray();
        self::assertSame('accepted', $page['items'][0]['status'], 'SMTP acceptance is not delivery.');
        self::assertSame([1, 1, 1], [$page['total'], $page['page'], $page['pages']]);
        $conversation = $client->request('GET', $this->path($contact, '/conversation'))->toArray();
        self::assertSame([self::MESSAGE, false], [$conversation['items'][0]['answer'], $conversation['items'][0]['quoted']]);
    }

    public function testRetriesReuseOneReplyAndOneIntentAndRejectDifferentContentOrParent(): void
    {
        $client = $this->client(Profile::Admin);
        $contact = $this->contact();
        $other = $this->contact();
        $id = Uuid::v7()->toRfc4122();
        $body = ['id' => $id, 'message' => self::MESSAGE];
        $first = $this->post($client, $contact, '/replies', $body);
        $second = $this->post($client, $contact, '/replies', $body);
        self::assertSame([202, 202], [$first->getStatusCode(), $second->getStatusCode()]);
        self::assertSame(409, $this->post($client, $contact, '/replies', ['id' => $id, 'message' => 'Changed'])->getStatusCode());
        self::assertSame(409, $this->post($client, $other, '/replies', $body)->getStatusCode());
        self::assertSame(409, $this->post($client, $contact, '/replies', $body + ['quote' => false])->getStatusCode());
        self::assertSame(422, $client->request('PATCH', $this->path($contact, ''), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['status' => 'invalid']])->getStatusCode());
        self::assertSame(202, $this->post($client, $contact, '/replies', $body)->getStatusCode(), 'A retry after a refused status change must reuse the reply.');
        self::assertSame([1, 1], [$this->rows('contact_reply'), $this->rows('mail_intent')]);
        $empty = $client->request('GET', $this->path($contact, '/replies?page=2&limit=1'))->toArray();
        self::assertSame([[], 1, 2, 1], [$empty['items'], $empty['total'], $empty['page'], $empty['pages']]);
        $legacyId = Uuid::v7()->toRfc4122();
        $legacyBody = self::MESSAGE . "\n\n> The unedited original";
        self::getContainer()->get(ContactReplies::class)->add(new ContactReply($legacyId, $contact, 'Legacy subject', $legacyBody, new \DateTimeImmutable()));
        $legacy = $this->post($client, $contact, '/replies', ['id' => $legacyId, 'message' => self::MESSAGE]);
        self::assertSame(202, $legacy->getStatusCode());
        self::assertSame($legacyBody, $legacy->toArray()['message']);
        self::assertSame([2, 1], [$this->rows('contact_reply'), $this->rows('mail_intent')], 'Retrying a historical reply cannot add an attributed quote or another intent.');
    }

    public function testTrashRefusesReplyPreviewAndNotesAndCancelsQueuedDeliveryWithoutLosingHistory(): void
    {
        $client = $this->client(Profile::Admin);
        $contact = $this->contact();
        $replyId = Uuid::v7()->toRfc4122();
        self::assertSame(202, $this->post($client, $contact, '/replies', ['id' => $replyId, 'message' => self::MESSAGE])->getStatusCode());
        $intent = $this->intent();
        self::assertSame(200, $client->request('POST', $this->path($contact, '/trash'), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());

        foreach (['/replies', '/reply-preview', '/notes'] as $path) {
            self::assertSame(409, $this->post($client, $contact, $path, ['id' => Uuid::v7()->toRfc4122(), 'message' => 'Must not be stored or sent'])->getStatusCode());
        }
        self::assertSame(200, $client->request('GET', $this->path($contact, ''))->getStatusCode(), 'Trash detail remains readable after refused mutations.');
        self::assertSame(1, $this->rows('contact_reply'));
        self::assertSame('contact_deleted', self::getContainer()->get(ContactReplyGuard::class)->refusal('contact-reply', $replyId));
        self::assertSame('cancelled', self::db()->fetchOne('SELECT status FROM mail_intent'));
        self::assertSame(200, $client->request('POST', $this->path($contact, '/restore'), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
        self::assertSame([1, 1], [$this->rows('contact_reply'), $this->rows('mail_intent')]);
        $transport = new RecordingTransport();
        self::getContainer()->get(SwitchableTransportFactory::class)->use($transport);
        self::getContainer()->get(SendMailIntentHandler::class)(new SendMailIntent($intent->id));
        self::assertSame([], $transport->accepted);
        self::assertSame('contact_trashed', self::db()->fetchOne('SELECT failure_reason FROM mail_intent'));
        $thread = $client->request('GET', $this->path($contact, '/conversation'))->toArray();
        $reply = array_first(array_filter($thread['items'], static fn (array $item): bool => 'reply' === $item['kind']));
        self::assertSame(['cancelled', 'contact_trashed'], [$reply['status'], $reply['cancellationReason']]);
    }

    public function testCorrelatedVisitorMailIsKeptInTrashWithoutNoticeAndSurvivesRestore(): void
    {
        $client = $this->client(Profile::Admin);
        $id = $this->contact();
        $headers = ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'];
        self::assertSame(200, $client->request('POST', $this->path($id, '/trash'), ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        $container = self::getContainer();
        $contact = $container->get(ContactRequests::class)->get($id);
        self::assertNotNull($contact);
        $at = new \DateTimeImmutable();
        $mailbox = self::createStub(\App\Core\Contact\Application\IncomingReplies::class);
        $mailbox->method('sourceKey')->willReturn(str_repeat('c', 64));
        $mailbox->method('read')->willReturn(new \App\Core\Mail\Application\InboundBatch(str_repeat('c', 64), null, 42, [new \App\Core\Mail\Application\InboundMessage(1, '<trash-reply@example.invalid>', '<confirmation@example.invalid>', [], $contact->email, ['reply@example.invalid'], $at, 'Visitor reply while request is trashed.', true, 3146000, attachments: [['name' => 'photo.jpg', 'bytes' => 3145728, 'part' => '2']], attachmentCount: 1)], 1, false, false));
        $references = self::createStub(\App\Core\Contact\Application\ReplyReferences::class);
        $references->method('byMessageId')->willReturn(new \App\Core\Mail\Application\AcceptedMailReference('contact-confirmation', $id, $contact->email, 'visitor', $at, ['reply@example.invalid']));
        $importer = new \App\Core\Contact\Application\ImportContactReplies($mailbox, $references, $container->get(ContactRequests::class), $container->get(ContactReplies::class), $container->get(\App\Core\Contact\Application\ContactImportCursors::class), $container->get(\App\Core\Shared\Application\Transaction::class), $container->get(\App\Core\Shared\Application\Clock::class), new \Symfony\Component\Lock\LockFactory(new \Symfony\Component\Lock\Store\InMemoryStore()), $container->get(\App\Core\Site\Application\MailRoutingReader::class), $container->get(\App\Core\Contact\Application\ContactStaffDirectory::class));
        self::assertSame(1, $importer->run()?->importedCount);
        // Simulate the migration rewind, with the original reply and successful count intact.
        self::db()->executeStatement('UPDATE contact_import_cursor SET last_uid = 0, unmatched_count = 0, failure_count = 0');
        $importer->run();
        self::assertSame(1, $container->get(\App\Core\Contact\Application\ContactImportCursors::class)->totals()['imported']);
        self::assertSame(1, $this->rows('contact_reply'));
        self::assertSame(0, $this->rows('mail_intent'), 'No operator notice is scheduled.');
        self::assertSame('trash', $client->request('GET', $this->path($id, ''))->toArray()['status']);
        self::assertSame(200, $client->request('POST', $this->path($id, '/restore'), ['headers' => $headers, 'body' => '{}'])->getStatusCode());
        $thread = $client->request('GET', $this->path($id, '/conversation'))->toArray();
        self::assertContains('photo.jpg', array_column($thread['items'], 'attachmentSummary'));
        self::assertContains('Visitor reply while request is trashed.', array_column($thread['items'], 'message'));
    }

    public function testDeleteErasesPersistedReplyAndPayloadAndAQueuedDeliveryCannotSendIt(): void
    {
        $client = $this->client(Profile::Admin);
        $contact = $this->contact();
        $replyId = Uuid::v7()->toRfc4122();
        self::assertSame(202, $this->post($client, $contact, '/replies', ['id' => $replyId, 'message' => self::MESSAGE])->getStatusCode());
        $intent = $this->intent();
        self::assertSame(200, $client->request('POST', $this->path($contact, '/trash'), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
        $response = $client->request('DELETE', $this->path($contact, ''), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
        self::assertSame(204, $response->getStatusCode());
        self::assertSame([0, 0, 1], [$this->rows('contact_request'), $this->rows('contact_reply'), $this->rows('mail_intent')]);
        $row = self::db()->fetchAssociative('SELECT address, payload, status FROM mail_intent');
        self::assertIsArray($row);
        self::assertSame(['payload' => null, 'status' => 'cancelled'], ['payload' => $row['payload'], 'status' => $row['status']]);
        self::assertStringStartsWith('anonymized:', $row['address']);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertNull(self::getContainer()->get(ContactReplies::class)->get($replyId));
        self::assertSame('contact_deleted', self::getContainer()->get(ContactReplyGuard::class)->refusal('contact-reply', $replyId));
        self::getContainer()->get(SendMailIntentHandler::class)(new SendMailIntent($intent->id));
        self::assertSame('cancelled', self::db()->fetchOne('SELECT status FROM mail_intent'));
        self::assertSame(404, $client->request('GET', $this->path($contact, '/replies'))->getStatusCode());
    }

    public function testEditorialAndAnonymousCannotReadPreviewOrEnqueue(): void
    {
        $client = $this->client(Profile::Editorial);
        $contact = $this->contact();
        self::assertSame(403, $client->request('GET', $this->path($contact, '/replies'))->getStatusCode());

        foreach (['/replies', '/reply-preview'] as $suffix) {
            $response = $this->post($client, $contact, $suffix, ['id' => Uuid::v7()->toRfc4122(), 'message' => self::MESSAGE]);
            self::assertSame(403, $response->getStatusCode());
            self::assertStringNotContainsString('canary', $response->getContent(false));
        }
        $client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $client->request('GET', $this->path($contact, '/replies'))->getStatusCode());
        self::assertSame([0, 0], [$this->rows('contact_reply'), $this->rows('mail_intent')]);
    }

    public function testValidationQuarantineOriginAndUnknownParentHaveNoSideEffects(): void
    {
        $client = $this->client(Profile::Admin);
        $contact = $this->contact();

        foreach ([['id' => 'bad', 'message' => 'Answer'], ['id' => Uuid::v7()->toRfc4122(), 'message' => 'Answer', 'quote' => null], ['id' => Uuid::v7()->toRfc4122(), 'message' => 'Answer', 'quote' => 'true'], ['id' => Uuid::v7()->toRfc4122(), 'message' => ' '], ['id' => Uuid::v7()->toRfc4122(), 'message' => str_repeat('x', 20001)], ['id' => Uuid::v7()->toRfc4122(), 'message' => 'Answer', 'to' => 'attacker@example.invalid']] as $body) {
            self::assertSame(422, $this->post($client, $contact, '/replies', $body)->getStatusCode());
        }
        $body = ['id' => Uuid::v7()->toRfc4122(), 'message' => self::MESSAGE];
        $spam = $this->post($client, $this->contact('en', ContactRequestStatus::Spam), '/replies', $body);
        self::assertSame(409, $spam->getStatusCode());
        self::assertSame('contact_spam', $spam->toArray(false)['code'], 'A spam enquiry has its own code, not the generic version conflict.');
        self::assertSame(404, $this->post($client, Uuid::v7()->toRfc4122(), '/reply-preview', $body)->getStatusCode());
        self::assertSame(403, $client->request('POST', $this->path($contact, '/replies'), ['headers' => ['Origin' => 'https://attacker.invalid'], 'json' => $body])->getStatusCode());
        self::assertSame([0, 0], [$this->rows('contact_reply'), $this->rows('mail_intent')]);
    }

    /** @return iterable<string,array{string}> */
    public static function locales(): iterable
    {
        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testRequestLanguageQuoteAndVerbatimAnswerAgreeInPreviewAndSentMail(string $locale): void
    {
        $client = $this->client(Profile::Contact);
        $contact = $this->contact($locale, message: "The unedited original\n<script>quote-canary</script>\nlast quote line");
        // Existing requests keep their language even after the site disables that language.
        self::db()->executeStatement('UPDATE settings SET locales = ?', [json_encode(['en'], \JSON_THROW_ON_ERROR)]);
        self::db()->executeStatement('UPDATE settings SET timezone = ?', ['Europe/Berlin']);
        $detail = $client->request('GET', $this->path($contact, ''))->toArray();
        $greetings = ['en' => 'Hello', 'de' => 'Guten Tag', 'pl' => 'Dzień dobry', 'fr' => 'Bonjour', 'es' => 'Hola', 'nl' => 'Goedendag', 'it' => 'Buongiorno'];
        self::assertSame([$greetings[$locale] . ' Example Visitor,', $locale], [$detail['greeting'], $detail['mailLanguage']]);
        $message = "\n" . $detail['greeting'] . "\nFirst  line\n\nSecond <script>canary</script>\n> " . str_repeat('verbatim ', 20) . "\n";
        $body = ['id' => Uuid::v7()->toRfc4122(), 'message' => $message];
        $note = 'private-note-canary-8f47';
        $this->post($client, $contact, '/notes', ['id' => Uuid::v7()->toRfc4122(), 'message' => $note]);
        $preview = $this->post($client, $contact, '/reply-preview', $body)->toArray();
        self::assertStringContainsString('lang="' . $locale . '"', $preview['html']);
        self::assertStringContainsString('&lt;script&gt;canary&lt;/script&gt;', $preview['html']);
        self::assertStringNotContainsString('<script>', $preview['html']);
        self::assertStringContainsString("First  line\n\nSecond &lt;script&gt;canary&lt;/script&gt;", $preview['html']);
        self::assertStringContainsString('white-space:pre-wrap', $preview['html']);
        self::assertStringContainsString($message . "\n\n", $preview['text']);
        self::assertStringContainsString("\n> The unedited original\n> <script>quote-canary</script>\n> last quote line\n\n", $preview['text']);
        $attributions = [
            'en' => 'On Nov 20, 2026, 12:30' . "\u{202f}" . 'AM, Example Visitor wrote:',
            'de' => 'Am 20.11.2026, 00:30 schrieb Example Visitor:',
        ];
        $attribution = $attributions[$locale] ?? null;

        if (null !== $attribution) {
            self::assertStringContainsString($message . "\n\n" . $attribution . "\n> The unedited original\n> <script>quote-canary</script>\n> last quote line\n\n", $preview['text']);
            self::assertStringContainsString($attribution . '</p>', $preview['html']);
        }
        self::assertStringContainsString('&lt;script&gt;quote-canary&lt;/script&gt;', $preview['html']);
        self::assertMatchesRegularExpression('/Second .*<\/p>\s*<p[^>]*>[^<]+<\/p>\s*<blockquote[^>]*>The unedited original.*last quote line<\/blockquote>/s', $preview['html']);
        self::assertSame('Re: Question  Bcc: no', $preview['subject']);
        $notices = ['en' => 'You can reply to this message directly.', 'de' => 'Sie können direkt auf diese Nachricht antworten.', 'pl' => 'Na tę wiadomość można odpowiedzieć bezpośrednio.', 'fr' => 'Vous pouvez répondre directement à ce message.', 'es' => 'Puede responder directamente a este mensaje.', 'nl' => 'U kunt rechtstreeks op dit bericht antwoorden.', 'it' => 'Può rispondere direttamente a questo messaggio.'];
        self::assertStringContainsString($notices[$locale], $preview['text']);
        self::assertStringContainsString($notices[$locale], $preview['html']);
        self::assertStringContainsString('Demo Studio GmbH', $preview['text']);
        self::assertStringContainsString('project-footer-override', $preview['html']);
        self::assertSame(0, $this->rows('mail_intent'));

        $withoutQuote = $this->post($client, $contact, '/reply-preview', $body + ['quote' => false])->toArray();
        self::assertStringNotContainsString('The unedited original', $withoutQuote['text'] . $withoutQuote['html']);
        self::assertStringContainsString($message . "\n\n", $withoutQuote['text']);
        self::assertSame(202, $this->post($client, $contact, '/replies', $body)->getStatusCode());
        $stored = $client->request('GET', $this->path($contact, '/conversation'))->toArray()['items'][1];
        self::assertSame([$message, true], [$stored['answer'], $stored['quoted']]);
        self::assertStringContainsString("\n> The unedited original", $stored['message']);

        if (null !== $attribution) {
            self::assertSame($message . "\n\n" . $attribution . "\n> The unedited original\n> <script>quote-canary</script>\n> last quote line", $stored['message']);
        }
        $mail = self::getContainer()->get(MailMessageBuilder::class)->build($this->intent())->email;
        self::assertSame([$preview['subject'], $preview['html'], $preview['text']], [$mail->getSubject(), $mail->getHtmlBody(), $mail->getTextBody()]);
        self::assertStringNotContainsString($note, $mail->getHeaders()->toString() . $mail->getHtmlBody() . $mail->getTextBody());
    }

    private function client(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::signInAs($client, self::staff('reply-operator@example.invalid', profiles: [$profile]));

        return $client;
    }
    private function contact(string $locale = 'de', ContactRequestStatus $status = ContactRequestStatus::Read, string $message = 'The unedited original'): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($id, 'Example Visitor', 'visitor@example.invalid', "Question\r\nBcc: no", $message, $locale, $status, str_repeat('a', 64), hash('sha256', $id), [], new \DateTimeImmutable('2026-11-19T23:30:00Z')));

        return $id;
    }
    private function path(string $contact, string $suffix): string
    {
        return '/api/admin/contact-requests/' . $contact . $suffix;
    }

    /** @param array<string,mixed> $body */
    private function post(Client $client, string $contact, string $suffix, array $body): ResponseInterface
    {
        return $client->request('POST', $this->path($contact, $suffix), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => $body]);
    }
    private function rows(string $table): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }
    private function intent(): MailIntent
    {
        $id = self::db()->fetchOne('SELECT id FROM mail_intent');
        $intent = self::getContainer()->get(MailIntents::class)->get((string) $id);
        self::assertInstanceOf(MailIntent::class, $intent);

        return $intent;
    }
}
