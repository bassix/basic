<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ReconcileContactDeletions;
use App\Core\Contact\Application\ReleaseContactRequest;
use App\Core\Contact\Application\ReplayContactDeletions;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\AntiSpam\IntakeCounter;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\SettingsEdit;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The admin inbox of contact requests (R-32-24, R-32-20, R-32-37, R-95-13, R-95-38): list, detail, status change,
 * delete and spam release, each for the profiles the catalog names and refused without data for the others.
 */
#[Group('critical')]
final class ContactInboxTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string LIST = '/api/admin/contact-requests';

    private const string EMAIL = 'canary-inbox-visitor-5e2a@example.invalid';

    private const string MESSAGE = 'canary-inbox-message-3f9c Please call me back about the offer.';

    private const array RECIPIENTS = ['canary-inbox-recipient@internal.invalid', 'canary-inbox-second@internal.invalid'];

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string NOT_FOUND = '{"type":"about:blank","title":"Not Found","status":404,"detail":"The requested resource was not found."}';

    private const string CONFLICT = '{"type":"about:blank","title":"Conflict","status":409,"detail":"The resource is not in a state that allows this request."}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[TestWith(['new'])]
    #[TestWith(['read'])]
    #[TestWith(['done'])]
    #[TestWith(['spam'])]
    public function testTrashPreservesStateAssignmentAndHistoryWithoutMail(string $state): void
    {
        $client = $this->signedIn(Profile::Admin);
        $id = $this->request(ContactRequestStatus::from($state), '2031-03-01 08:00:00');
        $actor = self::staff('trash-owner@example.invalid', profiles: [Profile::Contact]);
        self::db()->executeStatement('UPDATE contact_request SET assignee_id = ? WHERE id = ?', [$actor, $id]);
        $url = self::LIST . '/' . $id;
        self::assertSame(409, $this->send($client, 'DELETE', $url)->getStatusCode());
        $mail = $this->rows('mail_intent');
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash')->getStatusCode());
        self::assertSame('trash', $this->statusOf($id));
        $normal = $client->request('GET', self::LIST)->toArray();
        self::assertSame([0, 0, 0, 0, 1], [$normal['total'], $normal['counts']['new'], $normal['counts']['read'], $normal['counts']['open'], $normal['counts']['trash']], 'Dashboard and navigation use these live counts.');
        self::assertSame(0, $client->request('GET', self::LIST . '?assignment=unassigned')->toArray()['total']);
        self::assertSame([$id], array_column($client->request('GET', self::LIST . '?status=trash')->toArray()['items'], 'id'));
        self::assertSame(409, $this->send($client, 'PATCH', $url, ['status' => 'read'])->getStatusCode());
        self::assertSame(409, $this->send($client, 'PATCH', $url . '/assignment', ['assigneeId' => null])->getStatusCode());
        self::assertSame(409, $this->send($client, 'POST', $url . '/spam')->getStatusCode());
        self::assertSame(200, $this->send($client, 'POST', $url . '/restore')->getStatusCode());
        self::assertSame($state, $this->statusOf($id));
        self::assertSame($actor, self::db()->fetchOne('SELECT assignee_id FROM contact_request WHERE id = ?', [$id]));
        self::assertSame($mail, $this->rows('mail_intent'));
        self::assertSame(['trash', 'restore'], self::db()->fetchFirstColumn('SELECT kind FROM contact_activity WHERE contact_id = ? ORDER BY order_key', [$id]));
        self::assertSame(200, $this->send($client, 'POST', $url . '/trash')->getStatusCode());
        self::assertSame(204, $this->send($client, 'DELETE', $url)->getStatusCode());
        self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
    }

    public function testOpeningOnlyMarksANewRequestReadAndNeverReopensCompletedWork(): void
    {
        $client = $this->signedIn(Profile::Contact);
        $id = $this->request(ContactRequestStatus::New, '2031-03-01 08:00:00');
        $url = self::LIST . '/' . $id;
        $opening = ['status' => 'read', 'openedFrom' => $client->request('GET', $url)->toArray()['status']];
        self::assertSame('new', $opening['openedFrom']);
        self::assertSame('read', $this->send($client, 'PATCH', $url, $opening)->toArray()['status']);
        self::assertSame('done', $this->send($client, 'PATCH', $url, ['status' => 'done'])->toArray()['status']);
        $history = $this->rows('contact_activity');

        self::assertSame('done', $this->send($client, 'PATCH', $url, $opening)->toArray()['status']);
        self::assertSame(422, $this->send($client, 'PATCH', $url, ['status' => 'read', 'openedFrom' => 'done'])->getStatusCode());
        self::assertSame('done', $this->statusOf($id));
        self::assertSame($history, $this->rows('contact_activity'));

        self::assertSame('read', $this->send($client, 'PATCH', $url, ['status' => 'read'])->toArray()['status']);
        self::assertSame('read', $this->statusOf($id));
    }

    #[DataProvider('tabFilters')]
    public function testEveryTabCountsWhatTheFiltersShow(string $filter, int $new, int $read, int $done, int $spam, int $trash): void
    {
        $client = $this->signedIn(Profile::Contact);

        foreach ([['new', '01'], ['read', '02'], ['done', '02'], ['spam', '03'], ['trash', '02']] as [$status, $day]) {
            $this->request(ContactRequestStatus::from($status), '2031-03-' . $day . ' 08:00:00');
        }
        $expected = ['new' => $new, 'read' => $read, 'done' => $done, 'spam' => $spam, 'trash' => $trash, 'open' => $new + $read];

        foreach (['open', 'done', 'trash'] as $tab) {
            $page = $client->request('GET', self::LIST . '?status=' . $tab . $filter)->toArray();
            self::assertSame($expected, $page['counts'], $tab);
            self::assertSame($expected[$tab], $page['total'], $tab);
        }
    }

    /** @return iterable<string, array{string, int, int, int, int, int}> */
    public static function tabFilters(): iterable
    {
        yield 'no filter' => ['', 1, 1, 1, 1, 1];

        yield 'one day' => ['&from=2031-03-02&to=2031-03-02', 0, 1, 1, 0, 1];

        yield 'a word that all have' => ['&search=canary', 1, 1, 1, 1, 1];

        yield 'a word that none has' => ['&search=absent', 0, 0, 0, 0, 0];

        yield 'of nobody' => ['&assignment=unassigned', 1, 1, 1, 1, 1];

        yield 'mine' => ['&assignment=mine', 0, 0, 0, 0, 0];
    }

    public function testOpenWorklistCombinesStatusesBeforeFilteringSortingAndPaging(): void
    {
        $client = $this->signedIn(Profile::Contact);
        $old = $this->request(ContactRequestStatus::New, '2031-03-01 08:00:00');
        $read = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $new = $this->request(ContactRequestStatus::New, '2031-03-03 08:00:00');
        $this->request(ContactRequestStatus::Done, '2031-03-04 08:00:00');
        $this->request(ContactRequestStatus::Spam, '2031-03-05 08:00:00');
        $response = $client->request('GET', self::LIST . '?status=open&limit=2');
        $this->assertNoStore($response);
        $page = $response->toArray();
        self::assertSame([3, 2, 3], [$page['total'], $page['pages'], $page['counts']['open']]);
        self::assertSame([$new, $read], array_column($page['items'], 'id'));
        self::assertSame([$old], array_column($client->request('GET', self::LIST . '?status=open&limit=2&page=2')->toArray()['items'], 'id'));

        $actor = self::staff('worklist-owner@example.invalid', profiles: [Profile::Contact]);
        self::db()->executeStatement('UPDATE contact_request SET assignee_id = ? WHERE id = ?', [$actor, $read]);
        self::signInAs($client, $actor);
        $mine = $client->request('GET', self::LIST . '?status=open&assignment=mine&search=canary&from=2031-03-02&to=2031-03-02')->toArray();
        self::assertSame([1, [$read], 1], [$mine['total'], array_column($mine['items'], 'id'), $mine['counts']['open']], 'The numbers on the tabs follow the filters, as in the outbox.');
        self::assertSame('worklist-owner', $mine['items'][0]['assignee']['label']);
        self::assertSame([$old, $new], array_column($client->request('GET', self::LIST . '?status=open&assignment=unassigned&direction=asc')->toArray()['items'], 'id'));
        self::assertSame(422, $this->send($client, 'PATCH', self::LIST . '/' . $new, ['status' => 'open'])->getStatusCode(), 'Open is a list filter, never a stored state.');
        self::assertSame('new', $this->statusOf($new));
    }

    public function testLastReplyIsDeterministicMetadataOnlyAndProtectedByReplyPermission(): void
    {
        $client = $this->client();
        $client->disableReboot();
        $catalog = self::createStub(\App\Core\Identity\Application\PermissionCatalog::class);
        $actions = ['admin.access', 'contact.read', 'contact.reply'];
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        self::getContainer()->set(\App\Core\Identity\Application\PermissionCatalog::class, $catalog);
        self::signInAs($client, self::staff('worklist-reader@example.invalid', profiles: [Profile::Contact]));
        $id = $this->request(ContactRequestStatus::Read, '2031-03-01 08:00:00');
        $other = $this->request(ContactRequestStatus::Read, '2031-03-01 09:00:00');
        $at = new \DateTimeImmutable('2031-03-02 12:00:00+00:00');
        $replies = self::getContainer()->get(ContactReplies::class);
        $low = '00000000-0000-7000-8000-000000000001';
        $high = '00000000-0000-7000-8000-000000000002';
        $replies->add(new ContactReply($low, $id, 'hidden-subject-canary', 'hidden-body-canary', $at));
        $replies->add(ContactReply::incoming($high, $id, 'hidden-inbound-canary', 'hidden-sender@example.invalid', str_repeat('b', 64), 1, 2, null, true, $at));
        $outgoing = Uuid::v7()->toRfc4122();
        $replies->add(new ContactReply($outgoing, $other, 'foreign-canary', 'foreign-body', $at->modify('+1 hour')));
        $intent = \App\Core\Mail\Domain\MailIntent::queueWithId(Uuid::v7()->toRfc4122(), \App\Core\Contact\Application\SendContactReply::OCCASION, $outgoing, 'visitor', self::EMAIL, [], $at, null, null);
        self::getContainer()->get(\App\Core\Mail\Application\MailIntents::class)->add($intent);
        self::db()->executeStatement('UPDATE mail_intent SET status = ? WHERE id = ?', ['failed', $intent->id]);

        $page = $client->request('GET', self::LIST . '?status=open&limit=50')->toArray();
        $rows = array_column($page['items'], null, 'id');
        self::assertSame(['direction' => 'incoming', 'status' => 'received', 'createdAt' => $at->format(\DATE_ATOM)], $rows[$id]['lastReply']);
        self::assertSame('failed', $rows[$other]['lastReply']['status']);
        self::assertSame(['direction', 'status', 'createdAt'], array_keys($rows[$other]['lastReply']));
        self::assertStringNotContainsString('hidden-', json_encode($page, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('foreign-', json_encode($page, \JSON_THROW_ON_ERROR));

        $actions = ['admin.access', 'contact.read'];
        $private = $client->request('GET', self::LIST . '?status=open&limit=50')->toArray();
        self::assertSame($page['counts'], $private['counts']);

        foreach ($private['items'] as $row) {
            self::assertArrayNotHasKey('lastReply', $row);
        }
        self::assertSame(403, $client->request('GET', self::LIST . '/' . $id . '/replies')->getStatusCode());

        $before = array_map($this->rows(...), ['contact_activity', 'contact_reply', 'mail_intent']);
        self::assertSame(403, $this->send($client, 'PATCH', self::LIST . '/' . $id, ['status' => 'done'])->getStatusCode());
        self::assertSame(403, $this->send($client, 'PATCH', self::LIST . '/' . $id . '/assignment', ['assigneeId' => null])->getStatusCode());
        self::assertSame('read', $this->statusOf($id));
        self::assertSame($before, array_map($this->rows(...), ['contact_activity', 'contact_reply', 'mail_intent']));
    }

    public function testImportCountsAreReadOnlyPrivateAndDoNotExposeTheMailboxSource(): void
    {
        $contact = $this->signedIn(Profile::Contact);
        $response = $contact->request('GET', '/api/admin/contact-import-status');
        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(422, $contact->request('GET', '/api/admin/contact-import-status?page=0')->getStatusCode());
        self::assertSame(['importedCount', 'unmatchedCount', 'mailboxUnavailable', 'state', 'requestIds', 'page', 'pages'], array_keys($response->toArray()));
        self::assertStringNotContainsString('sourceKey', $response->getContent(false));

        // The worker found the mail server silent: the reason is named, and it goes with the first answer of the server.
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => '', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null], ['host' => 'imap-' . bin2hex(random_bytes(4)) . '.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'info@example.test', 'password' => null], new \DateTimeImmutable(), 'admin');
        $account->markVerified('imap');
        self::getContainer()->get(MailAccounts::class)->save($account);
        $state = self::getContainer()->get(MailServerState::class);
        $state->silent($account);
        $silent = $contact->request('GET', '/api/admin/contact-import-status');
        self::assertSame('mail_server_silent', $silent->toArray()['serverFault']);
        self::assertStringNotContainsString('example.test', $silent->getContent());
        $state->answered($account);
        self::assertArrayNotHasKey('serverFault', $contact->request('GET', '/api/admin/contact-import-status')->toArray());

        $editorial = $this->signedIn(Profile::Editorial, 'editorial-import@example.invalid');
        self::assertSame(403, $editorial->request('GET', '/api/admin/contact-import-status')->getStatusCode());
    }

    public function testAValidatedLatestLedgerSemanticallyReplaysDeletionOverOlderContactRows(): void
    {
        $id = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $replyId = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactReplies::class)->add(ContactReply::incoming($replyId, $id, 'Imported canary', self::EMAIL, str_repeat('c', 64), 5, 9, null, false, new \DateTimeImmutable('2031-03-02 09:00:00+00:00')));
        $directory = realpath(sys_get_temp_dir()) . '/contact-replay-' . bin2hex(random_bytes(8));
        $source = new FilesystemContactDeletionLedger($directory);
        $operationId = $source->beginDeletion($id, new \DateTimeImmutable('2031-03-03 09:00:00+00:00'));
        $source->markCommitted($operationId);

        try {
            $replay = self::getContainer()->get(ReplayContactDeletions::class);
            self::assertSame(1, $replay($directory . '/deletions.jsonl'));
            self::assertSame(0, $replay($directory . '/deletions.jsonl'), 'A second replay is idempotent.');
            self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
            self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_reply WHERE id = ?', [$replyId]));
            self::assertSame($id, self::db()->fetchOne('SELECT id FROM contact_deletion WHERE id = ?', [$id]));
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    public function testAZeroMatchRestoreReplayPreservesTheCompleteLatestLedger(): void
    {
        $id = Uuid::v7()->toRfc4122();
        self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
        $directory = realpath(sys_get_temp_dir()) . '/contact-empty-replay-' . bin2hex(random_bytes(8));
        $source = new FilesystemContactDeletionLedger($directory);
        $operation = $source->beginDeletion($id, new \DateTimeImmutable('2031-03-03 09:00:00+00:00'));
        $source->markCommitted($operation);
        $path = $directory . '/deletions.jsonl';
        $original = file_get_contents($path);
        self::assertIsString($original);

        try {
            $replay = self::getContainer()->get(ReplayContactDeletions::class);
            self::assertSame(0, $replay($path), 'An older backup can already lack every deleted source row.');
            self::assertSame(0, $replay($path), 'Retrying a no-op replay remains safe.');
            self::assertSame($original, file_get_contents($path), 'No-op replay cannot be relied on to republish the ledger.');
            self::assertSame([$id], $source->entriesFrom($path), 'The deletion must still protect a later recovery from an older backup.');
            self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
        } finally {
            @unlink($path);
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    /** bin/mail-lock.php exports an empty list on an installation that never deleted an enquiry; bin/restore.sh hands it to both commands. */
    public function testBothRestoreCommandsAcceptTheEmptyExportOfAnInstallationThatNeverDeleted(): void
    {
        $ledger = realpath(sys_get_temp_dir()) . '/contact-empty-export-' . bin2hex(random_bytes(8)) . '.jsonl';
        self::assertSame(0, file_put_contents($ledger, ''));
        self::assertTrue(chmod($ledger, 0600));
        $before = self::db()->fetchOne('SELECT COUNT(*) FROM contact_request');

        try {
            $application = new Application(self::$kernel ?? throw new \LogicException('Test kernel missing.'));
            $validate = new CommandTester($application->find('app:contact:validate-deletions'));
            self::assertSame(0, $validate->execute(['path' => $ledger], ['interactive' => false]));
            self::assertStringContainsString('Validated 0 committed contact deletion identifiers.', $validate->getDisplay());
            $replay = new CommandTester($application->find('app:contact:replay-deletions'));
            self::assertSame(0, $replay->execute(['ledger' => $ledger], ['interactive' => false]));
            self::assertStringContainsString('0 contact requests removed by deletion replay.', $replay->getDisplay());
            self::assertSame($before, self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'));
            self::assertSame('', file_get_contents($ledger));
        } finally {
            @unlink($ledger);
        }
    }

    /** @return iterable<string, array{int}> */
    public static function failedPublicationAncestors(): iterable
    {
        yield 'journal directory' => [0];

        yield 'created parent' => [1];

        yield 'created root ancestor' => [2];
    }

    #[DataProvider('failedPublicationAncestors')]
    public function testFailedFirstJournalPublicationPreservesTheRequestAndReconcilesAsAborted(int $failureAt): void
    {
        $base = realpath(sys_get_temp_dir()) . '/contact-ledger-db-' . bin2hex(random_bytes(8));
        $directory = $base . '/new/ledger';
        $state = new \stdClass();
        $state->fail = true;
        $attempts = 0;
        $ledger = new FilesystemContactDeletionLedger($directory, static function (mixed $stream) use ($state, $failureAt, &$attempts): bool {
            self::assertIsResource($stream);

            if ($state->fail && $attempts++ === $failureAt) {
                return false;
            }

            return fsync($stream);
        });
        $container = self::getContainer();
        $container->set(ContactDeletionLedger::class, $ledger);
        $id = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $requests = $container->get(ContactRequests::class);
        self::assertInstanceOf(ContactRequests::class, $requests);
        $request = $requests->get($id);
        self::assertInstanceOf(ContactRequest::class, $request);

        try {
            try {
                $requests->remove($request);
                self::fail('A failed journal publication must stop the database deletion.');
            } catch (\RuntimeException $error) {
                self::assertSame('Contact deletion journal directory sync failed.', $error->getMessage());
            }
            self::assertSame($id, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
            self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_deletion WHERE id = ?', [$id]));
            self::assertSame([$id], array_values($ledger->pendingFrom($ledger->livePath())));
            $state->fail = false;
            $locks = $container->get('app.limiter_lock_factory');
            self::assertInstanceOf(LockFactory::class, $locks);
            $reconcile = new ReconcileContactDeletions($ledger, $requests, $locks);
            self::assertSame(['count' => 1, 'aborted' => [$id]], $reconcile());
            self::assertSame([], $ledger->pendingFrom($ledger->livePath()));
            self::assertSame([], $ledger->entriesFrom($ledger->livePath()));
            self::assertSame($id, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$id]));
            self::assertSame(['count' => 0, 'aborted' => []], $reconcile(), 'Recovery is idempotent and cannot delete the preserved request.');
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
            @rmdir($base . '/new');
            @rmdir($base);
        }
    }

    public function testArchiveReconciliationNamesOnlyNewlyAbortedEnquiries(): void
    {
        $directory = realpath(sys_get_temp_dir()) . '/contact-archive-' . bin2hex(random_bytes(8));
        $ledger = new FilesystemContactDeletionLedger($directory);
        self::getContainer()->set(ContactDeletionLedger::class, $ledger);
        $present = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $deleted = Uuid::v7()->toRfc4122();
        $at = new \DateTimeImmutable('2031-03-03 09:00:00+00:00');
        self::db()->insert('contact_deletion', ['id' => $deleted, 'deleted_at' => $at->format('Y-m-d H:i:s')]);

        try {
            $operation = $ledger->beginDeletion($present, $at);
            $ledger->beginDeletion($deleted, $at);
            $application = new Application(self::$kernel ?? throw new \LogicException('Test kernel missing.'));
            $command = new CommandTester($application->find('app:contact:reconcile-deletions'));
            self::assertSame(0, $command->execute(['--archive-only' => true]));
            $report = $command->getDisplay();
            self::assertStringContainsString('2 contact deletion outcomes reconciled.', $report);
            self::assertStringContainsString('Aborted contact deletions: 1', $report);
            self::assertStringContainsString($present, $report);
            self::assertStringContainsString('Delete permanently', $report);

            foreach ([$deleted, $operation, self::EMAIL, self::MESSAGE] as $private) {
                self::assertStringNotContainsString($private, $report);
            }
            self::assertSame([$deleted], $ledger->entriesFrom($ledger->livePath()));
            self::assertSame($present, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$present]));
            self::assertSame(0, $command->execute(['--archive-only' => true]));
            self::assertSame("0 contact deletion outcomes reconciled.\nAborted contact deletions: 0\n", $command->getDisplay(true));

            $ledger->beginDeletion($present, $at);
            self::assertSame(0, $command->execute([]));
            self::assertSame("1 contact deletion outcomes reconciled.\n", $command->getDisplay(true));
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    public function testInterruptedDeletionOutcomesUseOnlyTheOriginalLiveDatabaseEvidence(): void
    {
        $stillPresent = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $committed = $this->request(ContactRequestStatus::Read, '2031-03-02 09:00:00');
        $directory = realpath(sys_get_temp_dir()) . '/contact-reconcile-' . bin2hex(random_bytes(8));
        $source = new FilesystemContactDeletionLedger($directory);
        $at = new \DateTimeImmutable('2031-03-03 09:00:00+00:00');
        $source->beginDeletion($stillPresent, $at);
        $source->beginDeletion($committed, $at);

        try {
            self::db()->beginTransaction();

            try {
                self::db()->insert('contact_deletion', ['id' => $stillPresent, 'deleted_at' => $at->format('Y-m-d H:i:s')]);
                self::db()->executeStatement('DELETE FROM contact_request WHERE id = ?', [$stillPresent]);
                self::assertFalse(self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$stillPresent]));
            } finally {
                self::db()->rollBack();
            }

            self::assertSame($stillPresent, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$stillPresent]));
            self::db()->insert('contact_deletion', ['id' => $committed, 'deleted_at' => $at->format('Y-m-d H:i:s')]);
            self::db()->executeStatement('DELETE FROM contact_request WHERE id = ?', [$committed]);
            $lockFactory = self::getContainer()->get('app.limiter_lock_factory');
            self::assertInstanceOf(LockFactory::class, $lockFactory);
            $requests = self::getContainer()->get(ContactRequests::class);
            self::assertInstanceOf(ContactRequests::class, $requests);
            $reconcile = new ReconcileContactDeletions($source, $requests, $lockFactory);

            self::assertSame(['count' => 2, 'aborted' => [$stillPresent]], $reconcile());
            self::assertSame([$committed], $source->entriesFrom($source->livePath()));
            self::assertSame($stillPresent, self::db()->fetchOne('SELECT id FROM contact_request WHERE id = ?', [$stillPresent]));
            self::assertSame(['count' => 0, 'aborted' => []], $reconcile(), 'Resolved outcomes are not appended again.');
        } finally {
            @unlink($directory . '/deletions.jsonl');
            @unlink($directory . '/.snapshot.lock');
            @rmdir($directory);
        }
    }

    public function testTheContactServiceListsNewRequestsNewestFirstWithTotalsPagesAndCountsWithoutStore(): void
    {
        $client = $this->signedIn(Profile::Contact);
        $oldest = $this->request(ContactRequestStatus::New, '2031-03-01 08:00:00');
        $newest = $this->request(ContactRequestStatus::New, '2031-03-03 08:00:00');
        $middle = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');
        $this->request(ContactRequestStatus::Read, '2031-03-03 09:00:00');
        $this->request(ContactRequestStatus::Spam, '2031-03-03 10:00:00');

        $response = $client->request('GET', self::LIST . '?status=new&page=1');

        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        $page = $response->toArray();
        self::assertSame([$newest, $middle, $oldest], array_column($page['items'], 'id'));
        self::assertSame([3, 1, 1, ['new' => 3, 'read' => 1, 'done' => 0, 'spam' => 1, 'trash' => 0, 'open' => 4]], [$page['total'], $page['page'], $page['pages'], $page['counts']]);
        self::assertSame(['id' => $newest, 'name' => 'Canary Visitor', 'email' => self::EMAIL, 'subject' => 'Question', 'message' => self::MESSAGE, 'status' => 'new', 'createdAt' => '2031-03-03T08:00:00+00:00', 'unreadReply' => false, 'replyWarning' => false], $page['items'][0]);

        $all = $client->request('GET', self::LIST . '?limit=2&page=2')->toArray();
        self::assertSame([5, 2, 3, [$newest, $middle]], [$all['total'], $all['page'], $all['pages'], array_column($all['items'], 'id')], 'Without a filter: spam and read first, then the new ones.');
    }

    public function testServerSortingAndSearchApplyBeforePagingAndRejectUnknownSortKeys(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $a = $this->request(ContactRequestStatus::New, '2031-03-01 08:00:00', [], 'Zulu', 'zulu@example.invalid');
        $b = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00', [], 'Alpha', 'alpha@example.invalid');
        $c = $this->request(ContactRequestStatus::New, '2031-03-03 08:00:00', [], 'Mango', 'mango@example.invalid');
        $first = $client->request('GET', self::LIST . '?status=new&sort=name&direction=asc&page=1&limit=2')->toArray();
        $second = $client->request('GET', self::LIST . '?status=new&sort=name&direction=asc&page=2&limit=2')->toArray();
        self::assertSame([$b, $c, $a], [...array_column($first['items'], 'id'), ...array_column($second['items'], 'id')]);
        self::assertSame(1, $client->request('GET', self::LIST . '?search=alpha%40example.invalid')->toArray()['total']);
        $bad = $client->request('GET', self::LIST . '?sort=canary');
        self::assertSame(422, $bad->getStatusCode());
        self::assertStringNotContainsString('canary', $bad->getContent(false));
    }

    public function testEveryInboxSortUsesTheWholeResultAndSearchAndDatesLimitTheMatchingTotal(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $rows = [
            $this->request(ContactRequestStatus::New, '2031-03-01 08:00:00', [], 'Zulu', 'b@example.invalid', null, 'Apple opening'),
            $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00', [], 'Alpha', 'd@example.invalid', 'Pear', 'Fruit question'),
            $this->request(ContactRequestStatus::New, '2031-03-03 08:00:00', [], 'Mango', 'a@example.invalid', 'Banana', 'Fruit question'),
            $this->request(ContactRequestStatus::New, '2031-03-04 08:00:00', [], 'Bravo', 'c@example.invalid', '  ', 'Cherry opening'),
        ];

        foreach ([
            'name'     => [$rows[1], $rows[3], $rows[2], $rows[0]],
            'email'    => [$rows[2], $rows[0], $rows[3], $rows[1]],
            'subject'  => [$rows[0], $rows[2], $rows[3], $rows[1]],
            'received' => $rows,
        ] as $sort => $ascending) {
            foreach (['asc' => $ascending, 'desc' => array_reverse($ascending)] as $direction => $expected) {
                $actual = [];

                foreach ([1, 2] as $page) {
                    $response = $client->request('GET', self::LIST . '?status=new&sort=' . $sort . '&direction=' . $direction . '&limit=2&page=' . $page);
                    self::assertSame(200, $response->getStatusCode(), $sort . ' ' . $direction);
                    array_push($actual, ...array_column($response->toArray()['items'], 'id'));
                }
                self::assertSame($expected, $actual, $sort . ' ' . $direction);
            }
        }
        $matching = $client->request('GET', self::LIST . '?status=new&search=opening&from=2031-03-02&to=2031-03-04')->toArray();
        self::assertSame([1, [$rows[3]], ['new' => 1, 'read' => 0, 'done' => 0, 'spam' => 0, 'trash' => 0, 'open' => 1]], [$matching['total'], array_column($matching['items'], 'id'), $matching['counts']]);
        self::assertSame(0, $client->request('GET', self::LIST . '?search=%25')->toArray()['total'], 'A search term is literal, not a SQL wildcard.');
    }

    public function testSpamActionKeepsContentAndPlansNoMailAndRespectsTheExistingPermission(): void
    {
        $id = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');
        $editorial = $this->signedIn(Profile::Editorial);
        self::assertSame(403, $this->send($editorial, 'POST', self::LIST . '/' . $id . '/spam')->getStatusCode());
        self::assertSame('new', $this->statusOf($id));

        $contact = $this->signedIn(Profile::Contact, 'contact@example.org');
        $response = $this->send($contact, 'POST', self::LIST . '/' . $id . '/spam');
        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(['spam', self::MESSAGE, []], [$response->toArray()['status'], $response->toArray()['message'], $this->intents()]);
        $again = $this->send($contact, 'POST', self::LIST . '/' . $id . '/spam');
        self::assertSame([409, self::CONFLICT], [$again->getStatusCode(), $again->getContent(false)]);
        self::assertSame('spam', $this->statusOf($id));
    }

    public function testSelectedRowMutationsLeaveTheSentinelAndForbiddenRowsUnchanged(): void
    {
        $first = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');
        $sentinel = $this->request(ContactRequestStatus::New, '2031-03-02 09:00:00');
        $third = $this->request(ContactRequestStatus::Read, '2031-03-02 10:00:00');
        $editor = $this->signedIn(Profile::Editorial);

        foreach ([$first, $third] as $id) {
            foreach ([['PATCH', '', ['status' => 'done']], ['POST', '/spam', []], ['DELETE', '', []], ['PATCH', '/assignment', ['assigneeId' => null]]] as [$method, $suffix, $body]) {
                self::assertSame(403, $this->send($editor, $method, self::LIST . '/' . $id . $suffix, $body)->getStatusCode());
            }
        }
        self::assertSame(['new', 'new', 'read'], [$this->statusOf($first), $this->statusOf($sentinel), $this->statusOf($third)]);
        $contact = $this->signedIn(Profile::Contact, 'bulk-contact@example.org');

        foreach ([$first, $third] as $id) {
            self::assertSame(200, $this->send($contact, 'PATCH', self::LIST . '/' . $id, ['status' => 'done'])->getStatusCode());
        }
        self::assertSame(['done', 'new', 'done'], [$this->statusOf($first), $this->statusOf($sentinel), $this->statusOf($third)]);
        self::assertSame(200, $this->send($contact, 'POST', self::LIST . '/' . $first . '/spam')->getStatusCode());
        self::assertSame(422, $this->send($contact, 'PATCH', self::LIST . '/' . $first, ['status' => 'done'])->getStatusCode());
        self::assertSame(['spam', 'new', 'done'], [$this->statusOf($first), $this->statusOf($sentinel), $this->statusOf($third)]);
    }

    public function testThePageBoundsAreClampedAndUnknownValuesRefusedWithoutEcho(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $baseline = $client->request('GET', self::LIST)->toArray();
        $total = $baseline['total'] + 51;
        $pages = (int) ceil($total / 50);

        $start = new \DateTimeImmutable('2031-03-01 08:00:00');
        $ids = [];

        for ($i = 0; $i < 51; ++$i) {
            $ids[] = $this->request(ContactRequestStatus::Done, $start->modify('+' . $i . ' minutes')->format('Y-m-d H:i:s'));
        }

        $first = $client->request('GET', self::LIST . '?page=0&limit=1000')->toArray();
        self::assertSame([1, $pages, $total, 50], [$first['page'], $first['pages'], $first['total'], \count($first['items'])], 'page 0 counts as 1; limit 1000 is clamped to 50.');
        $second = $client->request('GET', self::LIST . '?page=2&limit=1000')->toArray();
        self::assertSame([2, $pages, min(50, $total - 50)], [$second['page'], $second['pages'], \count($second['items'])], 'The second page contains the next window of at most 50 requests.');
        self::assertSame([[1, $total, 1], [1, $total, 1]], array_map(static fn (array $page): array => [$page['page'], $page['pages'], \count($page['items'])], [$client->request('GET', self::LIST . '?page=-3&limit=0')->toArray(), $client->request('GET', self::LIST . '?limit=-5')->toArray()]), 'Negative and zero values are clamped to 1.');
        self::assertSame([], $client->request('GET', self::LIST . '?page=' . ((int) ceil($total / 20) + 1))->toArray()['items']);

        foreach (['status=canary-filter', 'status[]=new', 'page=--1', 'limit=abc', 'limit[]=20', 'limit=25.0', 'limit=2e1', 'limit=1000000', 'page=1e3'] as $query) {
            $response = $client->request('GET', self::LIST . '?' . $query);

            self::assertSame(422, $response->getStatusCode(), $query);
            self::assertSame('validation', $response->toArray(false)['code']);
            self::assertStringNotContainsString('canary-filter', $response->getContent(false));
        }
        $actor = self::staff('sized-inbox@example.invalid', profiles: [Profile::Contact]);
        self::signInAs($client, $actor);
        $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');

        foreach (array_slice($ids, 0, 26) as $id) {
            self::db()->executeStatement('UPDATE contact_request SET assignee_id = ? WHERE id = ?', [$actor, $id]);
        }
        $before = array_map($this->rows(...), ['contact_request', 'contact_activity', 'contact_reply', 'mail_intent']);

        foreach ([20, 25, 50] as $limit) {
            foreach (['team' => $ids, 'mine' => array_slice($ids, 0, 26), 'unassigned' => array_slice($ids, 26)] as $assignment => $expected) {
                $actual = [];
                $pages = (int) ceil(\count($expected) / $limit);

                for ($number = 1; $number <= $pages; ++$number) {
                    $response = $client->request('GET', self::LIST . '?status=done&search=canary&from=2031-03-01&to=2031-03-01&sort=received&direction=asc&assignment=' . $assignment . '&limit=' . $limit . '&page=' . $number);
                    $this->assertNoStore($response);
                    $page = $response->toArray();
                    self::assertSame([\count($expected), $pages, $number], [$page['total'], $page['pages'], $page['page']]);
                    self::assertSame(['new' => 0, 'read' => 0, 'done' => \count($expected), 'spam' => 0, 'trash' => 0, 'open' => 0], $page['counts'], 'Tab counts follow the filters at every size and assignment scope.');
                    self::assertSame(array_slice($expected, ($number - 1) * $limit, $limit), array_column($page['items'], 'id'));
                    array_push($actual, ...array_column($page['items'], 'id'));
                }
                self::assertSame($expected, $actual);
            }
        }
        self::assertSame($before, array_map($this->rows(...), ['contact_request', 'contact_activity', 'contact_reply', 'mail_intent']));
    }

    public function testTheDetailReturnsEveryFieldIncludingExtraAndReadingChangesNoStatus(): void
    {
        $client = $this->signedIn(Profile::Contact);
        $id = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00', ['company' => 'Canary Ltd']);

        $response = $client->request('GET', self::LIST . '/' . $id);

        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(['greeting' => 'Guten Tag Canary Visitor,', 'mailLanguage' => 'de', 'id' => $id, 'name' => 'Canary Visitor', 'email' => self::EMAIL, 'subject' => 'Question', 'message' => self::MESSAGE, 'locale' => 'de', 'status' => 'new', 'extra' => ['company' => 'Canary Ltd'], 'createdAt' => '2031-03-02T08:00:00+00:00', 'attachments' => [], 'unreadReply' => false, 'replyWarning' => false], $response->toArray());
        self::assertSame('new', $this->statusOf($id), 'GET never changes state (R-95-38).');
    }

    public function testAnUnknownOrMalformedIdIs404WithoutMetadata(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $this->request(ContactRequestStatus::Spam, '2031-03-02 08:00:00');

        foreach (['01890000-0000-7000-8000-000000000000', 'not-a-uuid', str_repeat('9', 80)] as $id) {
            foreach ([['GET', ''], ['PATCH', ''], ['DELETE', ''], ['POST', '/release']] as [$method, $suffix]) {
                $response = $this->send($client, $method, self::LIST . '/' . $id . $suffix, 'PATCH' === $method ? ['status' => 'read'] : []);

                self::assertSame(404, $response->getStatusCode(), $method . ' ' . $id);
                self::assertSame(self::NOT_FOUND, $response->getContent(false));
                $this->assertNoStore($response);
            }
        }
    }

    /** @return iterable<string, array{Profile}> */
    public static function inboxProfiles(): iterable
    {
        yield 'contact service' => [Profile::Contact];

        yield 'admin' => [Profile::Admin];
    }

    #[DataProvider('inboxProfiles')]
    public function testTheContactServiceAndAdminsMoveARequestWithinTheInbox(Profile $profile): void
    {
        $client = $this->signedIn($profile);
        $id = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');

        foreach (['read', 'done', 'done', 'new'] as $status) {
            $response = $this->send($client, 'PATCH', self::LIST . '/' . $id, ['status' => $status]);

            self::assertSame(200, $response->getStatusCode(), $status);
            $this->assertNoStore($response);
            self::assertSame($status, $response->toArray()['status']);
            self::assertSame($status, $this->statusOf($id));
        }
    }

    public function testAnInvalidStatusTransitionOrBodyIs422AndChangesNothing(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $id = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');
        $spam = $this->request(ContactRequestStatus::Spam, '2031-03-02 09:00:00');
        $cases = [
            [$id, ['status' => 'canary-status'], 'validation', 'invalid'],
            [$id, ['status' => 7], 'validation', 'invalid'],
            [$id, ['status' => 'spam'], 'validation', 'transition'],
            [$spam, ['status' => 'read'], 'validation', 'transition'],
            [$id, ['status' => 'read', 'canary-field' => self::EMAIL], 'invalid_request', null],
            [$id, [], 'invalid_request', null],
            [$id, ['read'], 'invalid_request', null],
        ];

        foreach ($cases as [$target, $body, $code, $violation]) {
            $response = $this->send($client, 'PATCH', self::LIST . '/' . $target, $body);

            self::assertSame(422, $response->getStatusCode(), (string) json_encode($body));
            $problem = $response->toArray(false);
            self::assertSame($code, $problem['code']);
            self::assertSame(null === $violation ? null : [['field' => 'status', 'code' => $violation]], $problem['violations'] ?? null);
            self::assertStringNotContainsString('canary', $response->getContent(false), 'The problem echoes nothing of the body or the request.');
        }
        self::assertSame(['new', 'spam'], [$this->statusOf($id), $this->statusOf($spam)]);
    }

    public function testAForeignOriginOrAFormBodyChangesNothing(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $id = $this->request(ContactRequestStatus::Spam, '2031-03-02 08:00:00');

        foreach ([['https://evil.example', 'application/json'], [self::ORIGIN, 'application/x-www-form-urlencoded'], [null, 'application/json']] as [$origin, $type]) {
            $headers = ['Content-Type' => $type] + (null === $origin ? [] : ['Origin' => $origin]);

            foreach ([['PATCH', ''], ['DELETE', ''], ['POST', '/release']] as [$method, $suffix]) {
                $response = $client->request($method, self::LIST . '/' . $id . $suffix, ['headers' => $headers, 'body' => '{"status":"read"}']);

                self::assertSame(403, $response->getStatusCode(), $method . ' ' . $type);
            }
        }
        self::assertSame(['spam', []], [$this->statusOf($id), $this->intents()], 'R-95-38: refused before the body is read.');
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function testOnlyAdminsDelete(bool $active): void
    {
        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('contact', $active);
        $id = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $contact = $this->signedIn(Profile::Contact);

        $response = $this->send($contact, 'DELETE', self::LIST . '/' . $id);

        self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame('read', $this->statusOf($id));

        foreach (['trash', 'restore'] as $action) {
            self::assertSame(403, $this->send($contact, 'POST', self::LIST . '/' . $id . '/' . $action)->getStatusCode());
        }

        if (!$active) {
            foreach ([self::LIST . '?search=canary', self::LIST . '/' . $id] as $protected) {
                $denied = $contact->request('GET', $protected);
                self::assertSame([403, self::FORBIDDEN], [$denied->getStatusCode(), $denied->getContent(false)], 'Contact service cannot use data-protection exemptions.');
            }
        }

        $admin = $this->signedIn(Profile::Admin, 'anna@example.org');
        $found = $admin->request('GET', self::LIST . '?search=' . rawurlencode(self::EMAIL))->toArray();
        self::assertSame([$id], array_column($found['items'], 'id'));
        $path = self::LIST . '/' . $found['items'][0]['id'];
        $detail = $admin->request('GET', $path);
        self::assertSame(self::EMAIL, $detail->toArray()['email']);
        $this->assertNoStore($detail);

        if (!$active) {
            self::assertSame(404, $this->send($admin, 'PATCH', $path, ['status' => 'done'])->getStatusCode());
            self::assertSame(404, $this->send($admin, 'POST', $path . '/replies')->getStatusCode());
            self::assertSame('read', $this->statusOf($id));
            self::assertSame([], $this->intents());
            self::signInAs($admin, self::staff('editor-off@example.org', profiles: [Profile::Editorial]));

            foreach ([self::LIST, $path] as $protected) {
                $denied = $admin->request('GET', $protected);
                self::assertSame([403, self::FORBIDDEN], [$denied->getStatusCode(), $denied->getContent(false)]);
            }

            self::signInAs($admin, self::staff('privacy-admin@example.org'));
        }

        self::assertSame(200, $this->send($admin, 'POST', $path . '/trash')->getStatusCode());
        $response = $this->send($admin, 'DELETE', $path);

        self::assertSame(204, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertNull($this->statusOf($id));
    }

    public function testTheReleasePlansTheDeliveryExactlyOnceAndASecondReleaseIs409(): void
    {
        $client = $this->signedIn(Profile::Admin);
        $this->routeToRecipients();
        $spam = $this->request(ContactRequestStatus::Spam, '2031-03-02 08:00:00');
        $new = $this->request(ContactRequestStatus::New, '2031-03-02 09:00:00');

        $response = $this->send($client, 'POST', self::LIST . '/' . $spam . '/release');

        self::assertSame(200, $response->getStatusCode());
        $this->assertNoStore($response);
        self::assertSame(['new', 'new'], [$response->toArray()['status'], $this->statusOf($spam)]);
        self::assertSame([[$spam, 'contact-operator', self::RECIPIENTS[0]], [$spam, 'contact-operator', self::RECIPIENTS[1]]], $this->intents());
        self::assertSame(2, $this->rows('messenger_messages'));

        foreach ([$spam, $new] as $id) {
            $again = $this->send($client, 'POST', self::LIST . '/' . $id . '/release');

            self::assertSame([409, self::CONFLICT], [$again->getStatusCode(), $again->getContent(false)]);
            $this->assertNoStore($again);
        }
        self::assertCount(2, $this->intents(), 'No second plan (R-95-13).');
        self::assertSame(2, $this->rows('messenger_messages'));
    }

    public function testReleasingARequestTheSameProcessAlreadyLoadedStillPlansItsMails(): void
    {
        $this->signedIn(Profile::Admin);
        $this->routeToRecipients();
        $spam = $this->request(ContactRequestStatus::Spam, '2031-03-02 08:00:00');
        $requests = self::getContainer()->get(ContactRequests::class);
        self::assertInstanceOf(ContactRequest::class, $requests->get($spam));

        $released = self::getContainer()->get(ReleaseContactRequest::class)($spam);

        self::assertSame(['new', 'new'], [$released->status, $this->statusOf($spam)]);
        self::assertCount(2, $this->intents());
    }

    public function testRequestsTheInboxProcessedStillCountAgainstTheIntakeBudget(): void
    {
        $client = $this->signedIn(Profile::Contact);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetIntakePerHour: 2);
        $em->flush();
        $read = $this->request(ContactRequestStatus::New, '2031-03-04 09:30:00');
        $done = $this->request(ContactRequestStatus::New, '2031-03-04 09:40:00');
        $this->request(ContactRequestStatus::Spam, '2031-03-04 09:50:00');

        self::assertSame(200, $this->send($client, 'PATCH', self::LIST . '/' . $read, ['status' => 'read'])->getStatusCode());
        self::assertSame(200, $this->send($client, 'PATCH', self::LIST . '/' . $done, ['status' => 'done'])->getStatusCode());

        self::assertSame(2, self::getContainer()->get(IntakeCounter::class)->acceptedSince(new \DateTimeImmutable('2031-03-04 09:00:00')), 'read and done still count, spam does not (R-95-18).');
        $token = self::forge(self::now() - 60, self::now() - 60);
        $response = $client->request('POST', '/api/contact', ['json' => $token + ['name' => 'Third Visitor', 'email' => 'third@example.org', 'message' => 'One request more than the budget allows.', 'consent' => true, 'locale' => 'en', 'hp' => '']]);
        self::assertSame(429, $response->getStatusCode(), 'The budget of two is used up although both requests left `new`.');
    }

    public function testAPercentEncodedAdminPathIsNoStoreToo(): void
    {
        $client = $this->signedIn(Profile::Contact);

        foreach (['/api/%61dmin/contact-requests' => 200, '/api/%61dmin/contact-requests/unknown' => 404] as $path => $status) {
            $response = $client->request('GET', $path);

            self::assertSame($status, $response->getStatusCode(), $path);
            self::assertNoStore($response);
        }
    }

    public function testTheContactServiceCannotRelease(): void
    {
        $spam = $this->request(ContactRequestStatus::Spam, '2031-03-02 08:00:00');

        $response = $this->send($this->signedIn(Profile::Contact), 'POST', self::LIST . '/' . $spam . '/release');

        self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame(['spam', []], [$this->statusOf($spam), $this->intents()]);
    }

    public function testEditorialStaffGet403WithoutDataOrCountsAndAnonymous401(): void
    {
        $id = $this->request(ContactRequestStatus::New, '2031-03-02 08:00:00');
        $editorial = $this->signedIn(Profile::Editorial);
        $routes = [['GET', self::LIST . '?status=new&limit=50&page=2'], ['GET', self::LIST . '/' . $id], ['PATCH', self::LIST . '/' . $id], ['DELETE', self::LIST . '/' . $id], ['POST', self::LIST . '/' . $id . '/release']];

        foreach ($routes as [$method, $path]) {
            $response = $this->send($editorial, $method, $path, ['status' => 'read']);

            self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)], $method . ' ' . $path);
        }
        $anonymous = $this->client();

        foreach ($routes as [$method, $path]) {
            $response = $this->send($anonymous, $method, $path, ['status' => 'read']);
            self::assertSame(401, $response->getStatusCode(), $method . ' ' . $path);
            self::assertStringNotContainsString(self::EMAIL, $response->getContent(false));
            self::assertStringNotContainsString('counts', $response->getContent(false));
            self::assertStringNotContainsString('items', $response->getContent(false));
        }
        self::assertSame('new', $this->statusOf($id));
    }

    public function testTeamAssignmentAndPrivateHistoryRespectEligibilityAndPermissions(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $contactId = self::staff('team-contact@example.invalid', profiles: [Profile::Contact]);
        $adminId = self::staff('team-admin@example.invalid', profiles: [Profile::Admin]);
        $editorId = self::staff('team-editor@example.invalid', profiles: [Profile::Editorial]);
        $inactiveId = self::staff('team-inactive@example.invalid', 'deactivated', [Profile::Contact]);
        $contact = $this->client();
        self::signInAs($contact, $contactId);
        $requestId = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');

        $picker = $this->send($contact, 'GET', '/api/admin/contact-staff');
        self::assertSame(200, $picker->getStatusCode());
        $this->assertNoStore($picker);
        $members = $picker->toArray()['items'];
        self::assertEqualsCanonicalizing([$contactId, $adminId], array_column($members, 'id'));
        self::assertSame([], array_diff(array_keys($members[0]), ['id', 'label']));
        self::assertStringNotContainsString('team-contact@example.invalid', $picker->getContent(false));
        self::assertSame('team-contact', array_column($members, 'label', 'id')[$contactId], 'An account without a display name is listed by the part before the @, not as a generic entry.');
        self::assertNotContains($editorId, array_column($members, 'id'));
        self::assertNotContains($inactiveId, array_column($members, 'id'));

        foreach ([$editorId, $inactiveId, Uuid::v7()->toRfc4122()] as $invalid) {
            $refused = $this->send($contact, 'PATCH', self::LIST . '/' . $requestId . '/assignment', ['assigneeId' => $invalid]);
            self::assertSame(422, $refused->getStatusCode());
            self::assertNull($this->send($contact, 'GET', self::LIST . '/' . $requestId)->toArray()['assignee'] ?? null);
        }
        $assigned = $this->send($contact, 'PATCH', self::LIST . '/' . $requestId . '/assignment', ['assigneeId' => $contactId]);
        self::assertSame(200, $assigned->getStatusCode());
        self::assertSame($contactId, $assigned->toArray()['assignee']['id']);
        self::assertSame([$requestId], array_column($this->send($contact, 'GET', self::LIST . '?assignment=mine')->toArray()['items'], 'id'));
        self::assertSame([], $this->send($contact, 'GET', self::LIST . '?assignment=unassigned')->toArray()['items']);
        $other = $this->client();
        self::signInAs($other, $adminId);
        self::assertSame([], $this->send($other, 'GET', self::LIST . '?assignment=mine')->toArray()['items']);
        self::assertSame([$requestId], array_column($this->send($other, 'GET', self::LIST . '?assignment=team')->toArray()['items'], 'id'));
        self::assertSame(422, $this->send($contact, 'GET', self::LIST . '?assignment=everyone')->getStatusCode());

        $canary = 'private-team-note-6d2f never customer mail';
        $note = $this->send($contact, 'POST', self::LIST . '/' . $requestId . '/notes', ['id' => Uuid::v7()->toRfc4122(), 'message' => $canary]);
        self::assertSame(201, $note->getStatusCode());
        self::assertSame(['note', $canary, $contactId], [$note->toArray()['kind'], $note->toArray()['message'], $note->toArray()['author']['id']]);
        $history = $this->send($contact, 'GET', self::LIST . '/' . $requestId . '/activities');
        self::assertSame(200, $history->getStatusCode());
        $this->assertNoStore($history);
        self::assertSame($canary, $history->toArray()['items'][0]['message']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));

        $changed = $this->send($contact, 'PATCH', self::LIST . '/' . $requestId, ['status' => 'done']);
        self::assertSame(200, $changed->getStatusCode());
        $history = $this->send($contact, 'GET', self::LIST . '/' . $requestId . '/activities')->toArray();
        self::assertSame(['status', 'done', $contactId], [$history['items'][0]['kind'], $history['items'][0]['status'], $history['items'][0]['author']['id']]);
        self::assertSame(3, $history['total']);

        $editor = $this->client();
        self::signInAs($editor, $editorId);

        foreach ([['GET', '/api/admin/contact-staff'], ['GET', self::LIST . '/' . $requestId . '/activities'], ['POST', self::LIST . '/' . $requestId . '/notes']] as [$method, $path]) {
            self::assertSame(403, $this->send($editor, $method, $path, ['id' => Uuid::v7()->toRfc4122(), 'message' => 'forbidden'])->getStatusCode());
        }
        self::assertSame(200, $this->send($other, 'POST', self::LIST . '/' . $requestId . '/trash')->getStatusCode());
        self::assertSame(204, $this->send($other, 'DELETE', self::LIST . '/' . $requestId)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_activity'));
    }

    public function testAssignmentQueuesOneNoticeForAnotherPersonAndKeepsStaleAssignmentsSafe(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $workerId = self::staff('notice-worker@example.invalid', profiles: [Profile::Contact]);
        $otherId = self::staff('notice-other@example.invalid', profiles: [Profile::Contact]);
        $editorId = self::staff('notice-editor@example.invalid', profiles: [Profile::Editorial]);
        $worker = $this->client();
        self::signInAs($worker, $workerId);
        $requestId = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $path = self::LIST . '/' . $requestId . '/assignment';
        $notices = static fn (): array => self::db()->fetchAllAssociative("SELECT address, role, status FROM mail_intent WHERE occasion = 'contact-assignment'");

        // Assigning to oneself, repeating and unassigning send nothing.
        self::assertSame(200, $this->send($worker, 'PATCH', $path, ['assigneeId' => $workerId])->getStatusCode());
        self::assertSame(200, $this->send($worker, 'PATCH', $path, ['assigneeId' => null])->getStatusCode());
        self::assertSame([], $notices());

        // Assigning to another person queues exactly one mail to that person's address; the repeat adds none.
        self::assertSame(200, $this->send($worker, 'PATCH', $path, ['assigneeId' => $otherId])->getStatusCode());
        $this->send($worker, 'PATCH', $path, ['assigneeId' => $otherId]);
        self::assertSame([['address' => 'notice-other@example.invalid', 'role' => 'staff', 'status' => 'queued']], $notices());
        $payload = (string) self::db()->fetchOne("SELECT payload FROM mail_intent WHERE occasion = 'contact-assignment'");
        self::assertStringContainsString('"name":"Canary Visitor"', $payload);
        self::assertStringNotContainsString($requestId, $payload, 'The admin link is sealed.');

        $notice = json_decode($payload, true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame('Question', $notice['request']['fields']['subject']);
        $link = $notice['request']['fields']['link'];
        self::assertIsString($link);
        self::assertSame('/admin/contact/requests/' . $requestId, parse_url(self::getContainer()->get(FieldSealer::class)->open($link), \PHP_URL_PATH));

        // A refused assignee queues nothing; a role without the right gets 403.
        self::assertSame(422, $this->send($worker, 'PATCH', $path, ['assigneeId' => $editorId])->getStatusCode());
        $editor = $this->client();
        self::signInAs($editor, $editorId);
        self::assertSame(403, $this->send($editor, 'PATCH', $path, ['assigneeId' => $otherId])->getStatusCode());
        self::assertCount(1, $notices());

        // A stored assignee that no longer exists shows as an unlabelled id, never crashes and can be replaced.
        $ghost = Uuid::v7()->toRfc4122();
        self::db()->executeStatement('UPDATE contact_request SET assignee_id = ? WHERE id = ?', [$ghost, $requestId]);
        self::assertSame(['id' => $ghost], $this->send($worker, 'GET', self::LIST . '/' . $requestId)->toArray()['assignee']);
        self::assertSame($workerId, $this->send($worker, 'PATCH', $path, ['assigneeId' => $workerId])->toArray()['assignee']['id']);
    }

    public function testLosingContactAccessAfterSelectionRefusesAssignmentWithoutMail(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $adminId = self::staff('picker-admin@example.invalid', profiles: [Profile::Admin]);
        $targetId = self::staff('picker-target@example.invalid', profiles: [Profile::Contact]);
        $admin = $this->client();
        self::signInAs($admin, $adminId);
        $requestId = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $picker = $this->send($admin, 'GET', '/api/admin/contact-staff')->toArray();
        self::assertContains($targetId, array_column($picker['items'], 'id'));

        self::getContainer()->get(\App\Core\Identity\Application\StaffAccess::class)->changeProfiles($adminId, $targetId, ['profiles' => [Profile::Editorial->value]]);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $path = self::LIST . '/' . $requestId;
        self::assertSame(422, $this->send($admin, 'PATCH', $path . '/assignment', ['assigneeId' => $targetId])->getStatusCode());
        self::assertNull($this->send($admin, 'GET', $path)->toArray()['assignee'] ?? null);
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'contact-assignment'"));
    }

    public function testAFullMailQueueRejectsTheAssignmentAndRollsItBack(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $workerId = self::staff('rollback-worker@example.invalid', profiles: [Profile::Contact]);
        $otherId = self::staff('rollback-other@example.invalid', profiles: [Profile::Contact]);
        $thirdId = self::staff('rollback-third@example.invalid', profiles: [Profile::Contact]);
        $worker = $this->client();
        self::signInAs($worker, $workerId);
        $requestId = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        $path = self::LIST . '/' . $requestId . '/assignment';
        $intents = static fn (): int => (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'contact-assignment'");
        $assignee = static fn (): ?string => (static fn (mixed $value): ?string => \is_string($value) ? $value : null)(self::db()->fetchOne('SELECT assignee_id FROM contact_request WHERE id = ?', [$requestId]));
        self::assertSame(200, $this->send($worker, 'PATCH', $path, ['assigneeId' => $otherId])->getStatusCode());
        self::assertSame([$otherId, 1], [$assignee(), $intents()]);

        // The queue is full: 429 with a Retry-After header, the assignment stays as it was and no intent is added.
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
        $full = $this->send($worker, 'PATCH', $path, ['assigneeId' => $thirdId]);
        self::assertSame(429, $full->getStatusCode());
        self::assertArrayHasKey('retry-after', $full->getHeaders(false));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_activity WHERE contact_id = ?', [$requestId]), 'A refused queue admission rolls assignment history back too.');
        self::assertSame([$otherId, 1], [$assignee(), $intents()]);

        // With capacity back, the retry assigns and queues exactly one more mail.
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1000');
        self::assertSame(200, $this->send($worker, 'PATCH', $path, ['assigneeId' => $thirdId])->getStatusCode());
        self::assertSame([$thirdId, 2], [$assignee(), $intents()]);
    }

    public function testOffboardingClearsAssignmentButPreservesAuthorshipUntilHardDeletion(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $adminId = self::staff('offboard-admin@example.invalid', profiles: [Profile::Admin]);
        $workerId = self::staff('offboard-contact@example.invalid', profiles: [Profile::Contact]);
        $worker = $this->client();
        self::signInAs($worker, $workerId);
        $admin = $this->client();
        self::signInAs($admin, $adminId);
        $requestId = $this->request(ContactRequestStatus::Read, '2031-03-02 08:00:00');
        self::assertSame(200, $this->send($worker, 'PATCH', self::LIST . '/' . $requestId . '/assignment', ['assigneeId' => $workerId])->getStatusCode());
        $note = $this->send($worker, 'POST', self::LIST . '/' . $requestId . '/notes', ['id' => Uuid::v7()->toRfc4122(), 'message' => 'private account history']);
        self::assertSame(201, $note->getStatusCode());

        $access = self::getContainer()->get(\App\Core\Identity\Application\StaffAccess::class);
        $access->deactivate($adminId, $workerId);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertNull($this->send($admin, 'GET', self::LIST . '/' . $requestId)->toArray()['assignee'] ?? null);
        $history = $this->send($admin, 'GET', self::LIST . '/' . $requestId . '/activities')->toArray();
        self::assertSame($workerId, $history['items'][0]['author']['id'], 'Offboarding does not invent an unknown author.');

        $access->trash($adminId, $workerId);
        $history = $this->send($admin, 'GET', self::LIST . '/' . $requestId . '/activities')->toArray();
        self::assertSame($workerId, $history['items'][0]['author']['id'], 'The trash preserves the author.');
        $access->delete($adminId, $workerId);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $history = $this->send($admin, 'GET', self::LIST . '/' . $requestId . '/activities')->toArray();
        self::assertNull($history['items'][0]['author'], 'Hard deletion removes the staff reference and any private name.');
        self::assertNull(self::db()->fetchOne('SELECT author_id FROM contact_activity WHERE contact_id = ?', [$requestId]));
    }

    private function signedIn(Profile $profile, string $email = 'erik@example.org'): Client
    {
        $client = $this->client();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff($email, profiles: [$profile]));

        return $client;
    }

    private function assertNoStore(ResponseInterface $response): void
    {
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0] ?? '');
    }

    private function client(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array<mixed> $body sent as JSON, an empty array as `{}` */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        if ('GET' === $method) {
            return $client->request($method, $path);
        }

        return $client->request($method, $path, [
            'headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }

    /** @param array<string, mixed> $extra */
    private function request(ContactRequestStatus $status, string $createdAt, array $extra = [], string $name = 'Canary Visitor', string $email = self::EMAIL, ?string $subject = 'Question', string $message = self::MESSAGE): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($id, $name, $email, $subject, $message, 'de', $status, str_repeat('a', 64), hash('sha256', $id), $extra, new \DateTimeImmutable($createdAt)));
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        return $id;
    }

    private function routeToRecipients(): void
    {
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        OperatorEdit::apply($operator, contactRecipients: self::RECIPIENTS);
        $em->flush();
        $em->clear();
    }

    private function statusOf(string $id): ?string
    {
        $status = self::db()->fetchOne('SELECT status FROM contact_request WHERE id = ?', [$id]);

        return false === $status ? null : (string) $status;
    }

    /** @return list<array{string, string, string}> record, occasion and address of every intent */
    private function intents(): array
    {
        return array_map(static fn (array $row): array => [(string) $row['record_id'], (string) $row['occasion'], (string) $row['address']], self::db()->fetchAllAssociative('SELECT record_id, occasion, address FROM mail_intent ORDER BY address'));
    }

    private function rows(string $table): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }
}
