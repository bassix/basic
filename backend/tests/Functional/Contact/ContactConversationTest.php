<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class ContactConversationTest extends ApiTestCase
{
    use StaffAccounts;
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testOffModuleAllowsPrivacyCorrespondenceReadsButNoEditsOrReplies(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $actor = self::staff('privacy-thread@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $at = new \DateTimeImmutable('2031-03-02T12:00:00Z');
        self::getContainer()->get(ContactReplies::class)->add(new ContactReply(Uuid::v7()->toRfc4122(), $contact, 'Answer', 'privacy-reply-canary', $at, $actor));
        self::getContainer()->get(ContactActivities::class)->add(ContactActivity::note(Uuid::v7()->toRfc4122(), $contact, 'privacy-note-canary', $actor, $at));
        self::getContainer()->get(ModuleStates::class)->save('contact', false);
        $path = '/api/admin/contact-requests/' . $contact;
        $before = $this->state();
        $response = $client->request('GET', $path . '/conversation');
        self::assertSame(200, $response->getStatusCode());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(['reply', 'note'], array_column($response->toArray()['items'], 'kind'));
        self::assertStringContainsString('privacy-reply-canary', $response->getContent());
        self::assertStringContainsString('privacy-note-canary', $response->getContent());

        foreach ([['PATCH', ''], ['PATCH', '/assignment'], ['POST', '/replies'], ['POST', '/notes']] as [$method, $suffix]) {
            self::assertSame(404, $client->request($method, $path . $suffix, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['status' => 'done', 'message' => 'forbidden-write-canary']])->getStatusCode());
        }

        self::signInAs($client, self::staff('contact-thread@example.invalid', profiles: [Profile::Contact]));
        $denied = $client->request('GET', $path . '/conversation');
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('canary', $denied->getContent(false));
        self::assertSame($before, $this->state(), 'Reads and gated writes leave all contact and mail data untouched.');
    }

    public function testSharedOrderNewestWindowsAndPermissionFilteringBeforeCounting(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $actions = ['admin.access', 'contact.read', 'contact.reply'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        self::getContainer()->set(PermissionCatalog::class, $catalog);
        $actor = self::staff('thread-reader@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $empty = $client->request('GET', '/api/admin/contact-requests/' . $contact . '/conversation')->toArray();
        self::assertSame([[], 0, 1, 1], [$empty['items'], $empty['total'], $empty['page'], $empty['pages']]);
        $foreign = $this->contact();
        $at = new \DateTimeImmutable('2031-03-02T12:00:00+00:00');
        $ids = array_map(static fn (int $n): string => '00000000-0000-7000-8000-00000000000' . $n, range(1, 5));
        $ids[0] = '00000000-0000-7000-8000-000000000009';
        $ids[1] = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
        $ids[2] = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        $ids[3] = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
        $activities = self::getContainer()->get(ContactActivities::class);
        $replies = self::getContainer()->get(ContactReplies::class);
        $activities->add(ContactActivity::status($ids[0], $contact, ContactRequestStatus::Done, $actor, $at));
        $replies->add(new ContactReply($ids[1], $contact, 'Reply subject', "reply-canary\n\n> Initial request canary", $at, $actor));
        $activities->add(ContactActivity::note($ids[2], $contact, 'note-canary', $actor, $at));
        $replies->add(ContactReply::incoming($ids[3], $contact, 'customer-canary', 'sender-canary@example.invalid', 'source', 1, 1, null, true, $at));
        $activities->add(ContactActivity::assignment($ids[4], $contact, $actor, $actor, $at));
        $activities->add(ContactActivity::note(Uuid::v7()->toRfc4122(), $foreign, 'foreign-canary', $actor, $at));
        $intent = MailIntent::queue('contact-reply', $ids[1], 'visitor', 'visitor@example.invalid', [], $at);
        self::getContainer()->get(MailIntents::class)->add($intent);
        self::db()->executeStatement('UPDATE mail_intent SET status = ? WHERE id = ?', ['failed', $intent->id]);
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        $path = '/api/admin/contact-requests/' . $contact . '/conversation';
        $first = $client->request('GET', $path . '?limit=2');
        self::assertSame(200, $first->getStatusCode());
        self::assertStringContainsString('no-store', $first->getHeaders()['cache-control'][0]);
        $page = $first->toArray();
        self::assertSame([5, 1, 3], [$page['total'], $page['page'], $page['pages']]);
        self::assertSame([$ids[3], $ids[4]], array_column($page['items'], 'id'));
        self::assertSame(['customerReply', 'assignment'], array_column($page['items'], 'kind'));
        self::assertSame($actor, $page['items'][1]['assignee']['id']);
        self::assertSame([null, 'received', true], [$page['items'][0]['author'], $page['items'][0]['status'], $page['items'][0]['attachmentPresent']]);
        $older = $client->request('GET', $path . '?page=2&limit=2')->toArray();
        self::assertSame([$ids[1], $ids[2]], array_column($older['items'], 'id'));
        self::assertSame(['reply', 'note'], array_column($older['items'], 'kind'));
        self::assertSame(['reply-canary', true], [$older['items'][0]['answer'], $older['items'][0]['quoted']]);
        self::assertSame(['failed', $actor], [$older['items'][0]['status'], $older['items'][0]['author']['id']]);
        self::assertSame([$ids[0]], array_column($client->request('GET', $path . '?page=3&limit=2')->toArray()['items'], 'id'));
        self::assertSame([], $client->request('GET', $path . '?page=4&limit=2')->toArray()['items']);
        self::assertStringNotContainsString('foreign-canary', $first->getContent());

        $actions = ['admin.access', 'contact.read'];
        $before = $this->state();
        $reader = $client->request('GET', $path . '?limit=2', ['headers' => ['Origin' => 'https://foreign.invalid']])->toArray();
        self::assertSame([2, 1], [$reader['total'], $reader['pages']]);
        self::assertSame([$ids[0], $ids[4]], array_column($reader['items'], 'id'));
        self::assertStringNotContainsString('canary', json_encode($reader, \JSON_THROW_ON_ERROR));
        self::assertSame([], $client->request('GET', $path . '?page=2&limit=2')->toArray()['items']);

        foreach (['page=0', 'page[]=1', 'page=abc', 'limit=0', 'limit=-1', 'limit[]=20', 'limit=25.0', 'limit=2e1', 'limit=1000'] as $query) {
            self::assertSame(422, $client->request('GET', $path . '?' . $query)->getStatusCode());
        }
        self::assertSame(404, $client->request('GET', '/api/admin/contact-requests/' . Uuid::v7()->toRfc4122() . '/conversation')->getStatusCode());
        $actions = ['admin.access'];
        self::assertSame(403, $client->request('GET', $path)->getStatusCode());
        $denied = $client->request('GET', $path . '?limit=50');
        self::assertSame(403, $denied->getStatusCode());
        self::assertStringNotContainsString('items', $denied->getContent(false));
        self::assertStringNotContainsString('total', $denied->getContent(false));
        $client->getKernelBrowser()->getCookieJar()->clear();
        self::assertSame(401, $client->request('GET', $path)->getStatusCode());
        $anonymous = $client->request('GET', $path . '?limit=50');
        self::assertSame(401, $anonymous->getStatusCode());
        self::assertStringNotContainsString('items', $anonymous->getContent(false));
        self::assertStringNotContainsString('total', $anonymous->getContent(false));
        self::assertSame($before, $this->state(), 'Reads, denied reads and invalid queries change no request, activity, reply or intent.');
    }

    public function testDefaultAndCappedWindowsRestartAtTheNewestEntryAfterPermissionFiltering(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $actions = ['admin.access', 'contact.read', 'contact.reply'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        self::getContainer()->set(PermissionCatalog::class, $catalog);
        $actor = self::staff('bounded-thread@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $at = new \DateTimeImmutable('2031-03-02T12:00:00Z');
        $activities = self::getContainer()->get(ContactActivities::class);
        $ids = [];

        for ($number = 1; $number <= 51; ++$number) {
            $id = sprintf('00000000-0000-7000-8000-%012d', 52 - $number);
            $ids[] = $id;
            $activities->add(ContactActivity::status($id, $contact, ContactRequestStatus::Done, $actor, $at));
        }
        $private = Uuid::v7()->toRfc4122();
        $activities->add(ContactActivity::note($private, $contact, 'private-window-canary', $actor, $at));
        $activities->add(ContactActivity::note(Uuid::v7()->toRfc4122(), $this->contact(), 'foreign-window-canary', $actor, $at));
        $reply = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactReplies::class)->add(new ContactReply($reply, $contact, 'Answer', 'private-reply-canary', $at, $actor));
        $all = [...$ids, $private, $reply];
        $before = $this->state();
        $path = '/api/admin/contact-requests/' . $contact . '/conversation';

        foreach ([true, false] as $correspondence) {
            $actions = $correspondence ? ['admin.access', 'contact.read', 'contact.reply'] : ['admin.access', 'contact.read'];
            $expected = $correspondence ? $all : $ids;

            foreach (['' => 20, '?limit=999' => 50, '?page=1&limit=25' => 25] as $query => $limit) {
                $response = $client->request('GET', $path . $query);
                self::assertSame(200, $response->getStatusCode());
                self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
                $page = $response->toArray();
                self::assertSame([\count($expected), 1, (int) ceil(\count($expected) / $limit)], [$page['total'], $page['page'], $page['pages']]);
                self::assertSame(array_slice($expected, -$limit), array_column($page['items'], 'id'), 'Changing the API limit restarts the newest window, preserving tied insertion order.');
                self::assertStringNotContainsString('foreign-window-canary', $response->getContent());
                $complete = array_column($page['items'], 'id');

                for ($number = 2; $number <= $page['pages']; ++$number) {
                    $older = $client->request('GET', $path . '?page=' . $number . '&limit=' . $limit)->toArray();
                    $complete = [...array_column($older['items'], 'id'), ...$complete];
                }
                self::assertSame($expected, $complete, 'Every permitted entry appears once across the boundary.');

                if (!$correspondence) {
                    self::assertStringNotContainsString('private-', $response->getContent());
                }
            }
        }
        self::assertSame($before, $this->state(), 'Window reads never change requests, activities, replies or mail intents.');
    }

    public function testAssignReassignUnassignAreAtomicEventsAndDeletedAssigneesAreForgotten(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $actor = self::staff('thread-owner@example.invalid');
        $other = self::staff('thread-assignee@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $path = '/api/admin/contact-requests/' . $contact;

        foreach ([$actor, $actor, $other, null] as $assignee) {
            self::assertSame(200, $client->request('PATCH', $path . '/assignment', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['assigneeId' => $assignee]])->getStatusCode());
        }
        $thread = $client->request('GET', $path . '/conversation')->toArray();
        self::assertSame(3, $thread['total'], 'Repeating the same assignment creates no event.');
        self::assertSame(['assignment', 'assignment', 'assignment'], array_column($thread['items'], 'kind'));
        self::assertSame([$actor, $other, null], array_map(static fn (array $item): ?string => $item['assignee']['id'] ?? null, $thread['items']));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'), 'Only assigning another person sends a notification.');
        self::getContainer()->get(StaffAccess::class)->trash($actor, $other);
        self::getContainer()->get(StaffAccess::class)->delete($actor, $other);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $thread = $client->request('GET', $path . '/conversation')->toArray();
        self::assertNull($thread['items'][1]['assignee']);
        self::assertSame([true, true, false], array_column($thread['items'], 'assigned'));
        self::assertStringNotContainsString($other, json_encode($thread, \JSON_THROW_ON_ERROR));
        self::assertNull(self::db()->fetchOne("SELECT message FROM contact_activity WHERE kind = 'assignment' AND id = ?", [$thread['items'][1]['id']]));
    }

    public function testSameSecondReplyDoneAndDescendingClientNotesKeepInsertionOrderInEveryWindow(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $actor = self::staff('thread-order@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $at = new \DateTimeImmutable('2031-03-02T12:00:00Z');
        $replies = self::getContainer()->get(ContactReplies::class);
        $activities = self::getContainer()->get(ContactActivities::class);
        $reply = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
        $done = Uuid::v7()->toRfc4122();
        $notes = ['eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'];
        $replies->add(new ContactReply($reply, $contact, 'Answer', 'Answer', $at, $actor));
        $activities->add(ContactActivity::status($done, $contact, ContactRequestStatus::Done, $actor, $at));

        foreach ($notes as $id) {
            $activities->add(ContactActivity::note($id, $contact, $id, $actor, $at));
        }
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $path = '/api/admin/contact-requests/' . $contact;
        self::assertSame([$reply, $done, ...$notes], array_column($client->request('GET', $path . '/conversation')->toArray()['items'], 'id'));
        self::assertSame($notes, array_column($client->request('GET', $path . '/conversation?limit=2')->toArray()['items'], 'id'));
        self::assertSame([$reply, $done], array_column($client->request('GET', $path . '/conversation?limit=2&page=2')->toArray()['items'], 'id'));
        self::assertSame([$notes[1], $notes[0], $done], array_column($client->request('GET', $path . '/activities')->toArray()['items'], 'id'));
        self::assertSame([$reply], array_column($client->request('GET', $path . '/replies')->toArray()['items'], 'id'));
    }

    /** #3012: a colleague adds a note between the first and the second request; a delayed mail with an old date comes in too. */
    public function testOlderEntriesAreReachedOnceWhateverComesInMeanwhile(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $actor = self::staff('thread-window@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $activities = self::getContainer()->get(ContactActivities::class);
        // Three seconds for 21 entries: the time alone does not tell the order.
        $second = static fn (int $n): \DateTimeImmutable => new \DateTimeImmutable('2031-03-02T12:00:0' . intdiv($n, 7) . 'Z');
        $ids = [];

        for ($n = 0; $n < 21; ++$n) {
            $ids[] = $id = Uuid::v7()->toRfc4122();
            0 === $n % 4
                ? self::getContainer()->get(ContactReplies::class)->add(new ContactReply($id, $contact, 'Answer', 'reply ' . $n, $second($n), $actor))
                : $activities->add(ContactActivity::note($id, $contact, 'note ' . $n, $actor, $second($n)));
        }
        $path = '/api/admin/contact-requests/' . $contact . '/conversation';
        $first = $client->request('GET', $path)->toArray();
        self::assertSame(\array_slice($ids, 1), array_column($first['items'], 'id'));
        self::assertSame([21, 2], [$first['total'], $first['pages']]);

        $activities->add(ContactActivity::note($note = Uuid::v7()->toRfc4122(), $contact, 'meanwhile', $actor, $second(20)));
        self::getContainer()->get(ContactReplies::class)->add(ContactReply::incoming($mail = Uuid::v7()->toRfc4122(), $contact, 'late mail', 'visitor@example.invalid', 'source', 1, 1, null, false, new \DateTimeImmutable('2031-03-02T11:00:00Z')));
        self::assertSame($ids[1], $client->request('GET', $path . '?page=2')->toArray()['items'][2]['id'], 'Counted from the end, an entry of the first page comes back.');

        $older = $client->request('GET', $path . '?before=note:' . $ids[1])->toArray();
        self::assertSame([$mail, $ids[0]], array_column($older['items'], 'id'));
        self::assertSame([2, 1, 1], [$older['total'], $older['page'], $older['pages']]);

        // In steps of five every entry comes once, and in the order of the complete conversation.
        $all = $client->request('GET', $path . '?limit=50')->toArray()['items'];
        self::assertSame([$mail, ...$ids, $note], array_column($all, 'id'));
        $seen = [];
        $before = '';

        do {
            $step = $client->request('GET', $path . '?limit=5' . $before)->toArray();
            $seen = [...array_column($step['items'], 'id'), ...$seen];
            $before = '&before=' . $step['items'][0]['kind'] . ':' . $seen[0];
        } while ($step['pages'] > 1);
        self::assertSame(array_column($all, 'id'), $seen);

        $foreign = $this->contact();
        $activities->add(ContactActivity::note($other = Uuid::v7()->toRfc4122(), $foreign, 'foreign', $actor, $second(0)));

        foreach (['x', '', $ids[1], 'note:', 'other:' . $ids[1], 'note:' . $ids[0], 'reply:' . $ids[1], 'note:' . Uuid::v7()->toRfc4122(), 'note:' . $other] as $unknown) {
            self::assertSame(422, $client->request('GET', $path . '?before=' . $unknown)->getStatusCode());
        }
    }

    /** #3012: the browser names notes and replies, each in a table of its own. One id for both is two entries. */
    public function testANoteAndAReplyWithTheSameIdAreTwoEntriesAcrossEveryBorder(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $actor = self::staff('thread-twins@example.invalid');
        self::signInAs($client, $actor);
        $contact = $this->contact();
        $activities = self::getContainer()->get(ContactActivities::class);
        $replies = self::getContainer()->get(ContactReplies::class);
        $at = new \DateTimeImmutable('2031-03-02T12:00:00Z');
        [$one, $two] = [Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()];
        // In one table and the other first, so that no fixed order of the tables finds the right one.
        $activities->add(ContactActivity::note(Uuid::v7()->toRfc4122(), $contact, 'first', $actor, $at));
        $replies->add(new ContactReply($one, $contact, 'Answer', 'older reply', $at, $actor));
        $activities->add(ContactActivity::note($two, $contact, 'older note', $actor, $at));
        $activities->add(ContactActivity::note(Uuid::v7()->toRfc4122(), $contact, 'between', $actor, $at));
        $activities->add(ContactActivity::note($one, $contact, 'newer note', $actor, $at));
        $replies->add(new ContactReply($two, $contact, 'Answer', 'newer reply', $at, $actor));
        $path = '/api/admin/contact-requests/' . $contact . '/conversation';
        $texts = ['first', 'older reply', 'older note', 'between', 'newer note', 'newer reply'];
        self::assertSame($texts, array_column($client->request('GET', $path)->toArray()['items'], 'message'));

        foreach (range(1, 5) as $limit) {
            $seen = [];
            $before = '';

            for ($step = 0; $step < 6; ++$step) {
                $page = $client->request('GET', $path . '?limit=' . $limit . $before)->toArray();
                $seen = [...array_column($page['items'], 'message'), ...$seen];

                if (1 === $page['pages']) {
                    break;
                }
                $before = '&before=' . $page['items'][0]['kind'] . ':' . $page['items'][0]['id'];
            }
            self::assertSame($texts, $seen, 'Windows of ' . $limit);
        }
    }

    private function contact(): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($id, 'Visitor', 'visitor@example.invalid', 'Thread', 'Initial request canary', 'en', ContactRequestStatus::Read, 'ip', hash('sha256', $id), [], new \DateTimeImmutable()));

        return $id;
    }

    /** @return array<string,mixed> */
    private function state(): array
    {
        return [
            'requests' => self::db()->fetchAllAssociative('SELECT id,status,assignee_id FROM contact_request ORDER BY id'),
            'activity' => self::db()->fetchAllAssociative('SELECT * FROM contact_activity ORDER BY id'),
            'replies'  => self::db()->fetchAllAssociative('SELECT * FROM contact_reply ORDER BY id'),
            'intents'  => self::db()->fetchAllAssociative('SELECT * FROM mail_intent ORDER BY id'),
        ];
    }
}
