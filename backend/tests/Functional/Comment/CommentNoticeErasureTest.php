<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Comment\Infrastructure\Persistence\EraseCommentData;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailRouting;
use App\Tests\Support\CommentApiFixture;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/** The notice to the editors names the author of a comment and quotes the text: it is emptied with either of them (#2827). */
#[Group('critical')]
#[Group('content-v4')]
final class CommentNoticeErasureTest extends ApiTestCase
{
    use CommentApiFixture {
        setUp as private setUpComments;
    }
    use StaffAccounts;

    private const string NAME = 'Zelda Quist';

    private const string TEXT = 'A remark that only this person would make.';

    private string $admin;

    private RecordingTransport $server;

    #[\Override]
    protected function setUp(): void
    {
        $this->setUpComments();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $reader = self::createStub(MailRoutingReader::class);
        $reader->method('__invoke')->willReturn(new OperatorMailRouting(['contact@example.invalid'], [], ['moderation@example.invalid'], 'sender@example.invalid', 'bounce@example.invalid', 'reply@example.invalid'));
        $container->set(MailRoutingReader::class, $reader);
        MailWorker::settings($container);
        $this->admin = self::staff('operator@example.org');
        $this->server = new RecordingTransport();
    }

    /** @return iterable<string, array{bool}> */
    public static function authors(): iterable
    {
        yield 'a visitor whose comments are deleted' => [false];

        yield 'an account of today that is deleted' => [true];
    }

    #[DataProvider('authors')]
    public function testTheErasureEmptiesTheNoticesAndSendsNoneOfThem(bool $account): void
    {
        [$sent, $waiting, $erase] = $this->notices($account);
        $before = $this->rows();
        $erase();

        foreach ([$sent, $waiting] as $id) {
            $this->assertEmptied($id);
        }
        $after = $this->rows();
        self::assertSame(['accepted', 'cancelled'], [$after[$sent]['status'], $after[$waiting]['status']]);

        foreach (['occasion', 'address', 'created_at', 'accepted_at'] as $kept) {
            self::assertSame(array_column($before, $kept, 'id'), array_column($after, $kept, 'id'), 'The entry says when a notice went to whom.');
        }
        $this->send($waiting);
        self::assertCount(1, $this->server->accepted, 'A notice that waited is not sent any more.');

        $this->client->getKernelBrowser()->restart();
        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        $outbox = $this->client->request('GET', '/api/admin/outbox')->toArray();
        self::assertSame(2, $outbox['total']);
        $states = array_column($outbox['items'], 'sending', 'id');
        self::assertSame(['accepted', 'cancelled'], [$states[$sent], $states[$waiting]]);
        self::assertSame([null, null], array_column($outbox['items'], 'subject'));
        self::assertSame('accepted', $this->client->request('GET', '/api/admin/outbox/' . $sent)->toArray()['sending']);
    }

    /** What a version before #2827 left: the comment or its author is gone, and the notice is whole. */
    #[DataProvider('authors')]
    public function testNoticesFromBeforeTheUpdateAreNotSentAndTheDailyTaskEmptiesThem(bool $account): void
    {
        [$sent, $waiting] = $this->notices($account);
        $other = $this->submitted(['name' => 'Somebody Else', 'message' => 'This comment stays, and so does its notice.']);
        $account
            ? $this->db->executeStatement("UPDATE post_comment SET account_id = NULL, author_name = 'Former customer' WHERE account_id IS NOT NULL")
            : $this->db->executeStatement('DELETE FROM post_comment WHERE author_name = ?', [self::NAME], [ParameterType::STRING]);

        $this->send($waiting);
        self::assertCount(1, $this->server->accepted);
        self::assertSame(['cancelled', 'comment_erased'], [$this->rows()[$waiting]['status'], $this->rows()[$waiting]['failure_reason']]);
        self::assertStringContainsString(self::NAME, $this->stored($sent) ?? '');

        self::getContainer()->get(CommentNotices::class)();
        $this->assertEmptied($sent);
        $this->assertEmptied($waiting);
        self::assertStringContainsString('Somebody Else', (string) $this->rows()[$other]['payload']);
        $this->send($other);
        self::assertCount(2, $this->server->accepted);
    }

    public function testTheDeletionOfTheDataOfTheModuleEmptiesThemToo(): void
    {
        [$sent, $waiting] = $this->notices(false);

        foreach ($this->db->fetchFirstColumn('SELECT id FROM post_comment') as $comment) {
            self::assertTrue(self::getContainer()->get(EraseCommentData::class)->erase('comments', 'comments', (string) $comment));
        }
        $this->assertEmptied($sent);
        $this->assertEmptied($waiting);
    }

    /** After a restore: the account is back with its comments and notices, or only the notices are, as an older version left them. */
    #[DataProvider('backups')]
    public function testTheErasureReplayEmptiesTheNoticesToo(bool $accountIsBack): void
    {
        [$sent, $waiting, , $customer] = $this->notices(true);

        if (!$accountIsBack) {
            $this->db->executeStatement("UPDATE post_comment SET account_id = NULL, author_name = 'Former customer'");
            $this->db->executeStatement('DELETE FROM app_user WHERE id = ?', [$customer], [ParameterType::STRING]);
        }
        $ledger = (string) tempnam(sys_get_temp_dir(), 'notices-');

        try {
            file_put_contents($ledger, json_encode(['id' => $customer, 'at' => '2031-03-02T10:00:00+00:00']) . "\n");
            self::assertSame($accountIsBack ? 1 : 0, self::getContainer()->get(ReplayAccountErasures::class)($ledger));
        } finally {
            unlink($ledger);
        }
        $this->assertEmptied($sent);
        $this->assertEmptied($waiting);
        $this->send($waiting);
        self::assertCount(1, $this->server->accepted);
    }

    /** @return iterable<string, array{bool}> */
    public static function backups(): iterable
    {
        yield 'from before the erasure' => [true];

        yield 'from after an erasure of an older version' => [false];
    }

    /** @return list<string> */
    protected function enabledCommentModules(): array
    {
        return ['comments', 'customers'];
    }

    /** @return array{string, string, \Closure(): void, string} the notice that was sent, the one that waits, the erasure over HTTP, the author */
    private function notices(bool $account): array
    {
        $customer = $account ? self::staff('zelda.quist@example.org', profiles: [Profile::Customer]) : '';

        if ($account) {
            self::signInAs($this->client, $customer);
        }
        $sent = $this->submitted([], $account);
        $waiting = $this->submitted(['message' => self::TEXT . ' And a second one.'], $account);
        $this->send($sent);
        self::assertCount(1, $this->server->accepted);
        self::assertStringContainsString(self::NAME, $this->stored($sent) ?? '');
        self::assertStringContainsString(self::NAME, (string) $this->rows()[$waiting]['payload']);

        return [$sent, $waiting, $account ? fn () => $this->eraseAccount($customer) : $this->eraseComments(...), $customer];
    }

    /** @param array<string, mixed> $changes */
    private function submitted(array $changes, bool $account = false): string
    {
        $payload = $this->payload($changes + ['name' => self::NAME, 'message' => self::TEXT]);
        $response = $this->client->request('POST', $account ? '/api/account/comments' : '/api/comments/submissions', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => $account ? array_diff_key($payload, ['email' => true]) : $payload,
        ]);
        self::assertSame(202, $response->getStatusCode(), $response->getContent(false));

        return (string) $this->db->fetchOne("SELECT i.id FROM mail_intent i JOIN post_comment c ON c.id = i.record_id WHERE i.occasion = 'comment-notification' AND c.message = ?", [$payload['message']], [ParameterType::STRING]);
    }

    private function eraseComments(): void
    {
        self::signInAs($this->client, $this->admin);

        foreach (['trash' => 'pending', 'delete' => 'trash'] as $action => $status) {
            $items = array_map(static fn (string $id): array => ['id' => $id, 'status' => $status], $this->db->fetchFirstColumn('SELECT id FROM post_comment'));
            $response = $this->client->request('POST', '/api/admin/comments/bulk', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['action' => $action, 'items' => $items]]);
            self::assertSame([true, true], array_column($response->toArray()['items'], 'changed'));
        }
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }

    private function eraseAccount(string $id): void
    {
        $close = $this->client->request('POST', '/api/account/close', ['headers' => ['Origin' => 'http://localhost'], 'json' => ['password' => self::PASSWORD]]);
        self::assertSame(204, $close->getStatusCode());
        $this->client->getKernelBrowser()->restart();
        self::signInAs($this->client, $this->admin);
        $version = $this->client->request('GET', '/api/admin/customers/' . $id)->toArray()['version'];
        self::assertSame(204, $this->client->request('DELETE', '/api/admin/customers/' . $id, ['headers' => ['Origin' => 'http://localhost'], 'json' => ['version' => $version]])->getStatusCode());
        self::assertSame(['Former customer'], $this->db->fetchFirstColumn('SELECT DISTINCT author_name FROM post_comment'));
    }

    private function send(string $id): void
    {
        MailWorker::handler(self::getContainer(), $this->server)(new SendMailIntent($id));
    }

    private function assertEmptied(string $id): void
    {
        $row = $this->rows()[$id];
        self::assertSame([null, null, null, null], [$row['payload'], $row['subject'], $row['recipient_name'], $row['snapshot_path']]);
        self::assertNull($this->stored($id));
        self::assertSame(0, (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_content_erasure'), 'The stored file is deleted.');
    }

    /** The stored file, readable; null when the entry names none. */
    private function stored(string $id): ?string
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->clear();
        $intent = $em->find(MailIntent::class, $id);
        self::assertInstanceOf(MailIntent::class, $intent);

        return null === $intent->snapshotPath() ? null : quoted_printable_decode(self::getContainer()->get(MailSnapshotStore::class)->read($intent));
    }

    /** @return array<string, array<string, mixed>> */
    private function rows(): array
    {
        $rows = $this->db->fetchAllAssociative("SELECT * FROM mail_intent WHERE occasion = 'comment-notification' ORDER BY id");

        return array_column($rows, null, 'id');
    }
}
