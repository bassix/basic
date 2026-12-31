<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ReplayContactDeletions;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Contact\Infrastructure\AssignmentNotices;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\SendMailIntent;
use App\Tests\Support\AllTables;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Messenger\Exception\ExceptionInterface;
use Symfony\Component\Uid\Uuid;

/** The notice about an assigned request names the visitor to a colleague: it is emptied with the request (#2836). */
#[Group('critical')]
final class AssignmentNoticeErasureTest extends ApiTestCase
{
    use AllTables;
    use StaffAccounts;

    private const string LIST = '/api/admin/contact-requests';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private RecordingTransport $server;

    /** @var list<string> two colleagues who take over requests */
    private array $colleagues;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        MailWorker::settings(self::getContainer());
        $this->colleagues = [self::staff('first@example.org', profiles: [Profile::Contact]), self::staff('second@example.org', profiles: [Profile::Contact])];
        self::signInAs($this->client, self::staff('operator@example.org'));
        $this->server = new RecordingTransport();
    }

    public function testTheDeletionOfARequestEmptiesItsNoticesAndSendsNoneOfThem(): void
    {
        [$request, $failed, $waiting] = $this->notices();
        $before = $this->rows();
        self::assertSame(200, $this->send('POST', self::LIST . '/' . $request . '/trash')->getStatusCode());
        self::assertSame(204, $this->send('DELETE', self::LIST . '/' . $request)->getStatusCode());

        $after = $this->rows();
        $this->assertEmptied($failed, $waiting);

        foreach (['occasion', 'address', 'created_at'] as $kept) {
            self::assertSame(array_column($before, $kept, 'id'), array_column($after, $kept, 'id'), 'The entry says when a notice went to whom.');
        }
        self::assertSame(['failed', 'cancelled'], [$after[$failed]['status'], $after[$waiting]['status']]);
        self::assertSame([], $this->found());
        $this->deliver($waiting);
        self::assertSame([], $this->server->accepted, 'A notice that waited is not sent any more.');

        $outbox = $this->send('GET', '/api/admin/outbox')->toArray();
        self::assertEqualsCanonicalizing([$failed, $waiting], array_column($outbox['items'], 'id'));
    }

    /** Before #2836 a notice had an id of its own, and nothing but its sealed link says which request it is about. */
    public function testNoticesFromBeforeTheUpdateAreNotSentAndTheDailyTaskEmptiesThem(): void
    {
        [$request, $failed, $waiting] = $this->notices();
        $kept = $this->assign($this->request('Somebody Else'), $this->colleagues[0]);
        $this->asBeforeTheUpdate($request);

        $this->deliver($waiting);
        self::assertSame([], $this->server->accepted);
        self::assertSame(['cancelled', 'contact_deleted'], [$this->rows()[$waiting]['status'], $this->rows()[$waiting]['failure_reason']]);
        self::assertStringContainsString('Zelda Quist', (string) $this->rows()[$failed]['payload']);

        self::getContainer()->get(AssignmentNotices::class)();
        $this->assertEmptied($failed, $waiting);
        self::assertSame([], $this->found());
        self::assertStringContainsString('Somebody Else', (string) $this->rows()[$kept]['payload']);
        $this->deliver($kept);
        self::assertCount(1, $this->server->accepted, 'The request is there, so its notice goes out.');
    }

    /** After a restore: the request is back with its notices, or only the notices are, as an older version left them. */
    #[DataProvider('backups')]
    public function testTheReplayAfterARestoreEmptiesThemToo(bool $requestIsBack): void
    {
        [$request, $failed, $waiting] = $this->notices();

        if (!$requestIsBack) {
            $this->asBeforeTheUpdate($request);
        }
        $directory = realpath(sys_get_temp_dir()) . '/notice-replay-' . bin2hex(random_bytes(8));
        $journal = new FilesystemContactDeletionLedger($directory);
        $journal->markCommitted($journal->beginDeletion($request, new \DateTimeImmutable('2031-03-03 09:00:00+00:00')));

        try {
            // The order of bin/restore.sh: requests first, accounts last.
            self::assertSame($requestIsBack ? 1 : 0, self::getContainer()->get(ReplayContactDeletions::class)($directory . '/deletions.jsonl'));
            touch($directory . '/accounts.jsonl');
            chmod($directory . '/accounts.jsonl', 0600);
            self::assertSame(0, self::getContainer()->get(ReplayAccountErasures::class)($directory . '/accounts.jsonl'));
        } finally {
            array_map(unlink(...), array_filter([$directory . '/deletions.jsonl', $directory . '/accounts.jsonl', $directory . '/.snapshot.lock'], is_file(...)));
            rmdir($directory);
        }
        $this->assertEmptied($failed, $waiting);
        self::assertSame([], $this->found());
        $this->deliver($waiting);
        self::assertSame([], $this->server->accepted);
    }

    /** @return iterable<string, array{bool}> */
    public static function backups(): iterable
    {
        yield 'from before the deletion' => [true];

        yield 'from after a deletion of an older version' => [false];
    }

    /** @return array{string, string, string} the request, a notice the server refused for good, and one that waits */
    private function notices(): array
    {
        $request = $this->request('Zelda Quist');
        $failed = $this->assign($request, $this->colleagues[0]);
        $refusing = new RecordingTransport([RecordingTransport::REJECT]);

        for ($attempt = 0; $attempt < 3; ++$attempt) {
            try {
                MailWorker::handler(self::getContainer(), $refusing)(new SendMailIntent($failed));
                self::fail('The server refuses it.');
            } catch (ExceptionInterface) {
            }
        }
        $waiting = $this->assign($request, $this->colleagues[1]);

        foreach ([$failed => 'failed', $waiting => 'queued'] as $id => $status) {
            self::assertSame($status, $this->rows()[$id]['status']);
            self::assertStringContainsString('Zelda Quist', (string) $this->rows()[$id]['payload']);
        }

        return [$request, $failed, $waiting];
    }

    private function request(string $name): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(ContactRequests::class)->add(new ContactRequest($id, $name, strtolower(strtr($name, ' ', '.')) . '@example.org', 'The estate of ' . $name, 'A question.', 'en', ContactRequestStatus::Read, str_repeat('a', 64), hash('sha256', $id), [], new \DateTimeImmutable('2031-03-02 08:00:00')));
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        return $id;
    }

    private function assign(string $request, string $colleague): string
    {
        $before = array_keys($this->rows());
        self::assertSame(200, $this->send('PATCH', self::LIST . '/' . $request . '/assignment', ['assigneeId' => $colleague])->getStatusCode());
        $new = array_values(array_diff(array_keys($this->rows()), $before));
        self::assertCount(1, $new);

        return $new[0];
    }

    /** The request was deleted by a version that left the notices as they were. */
    private function asBeforeTheUpdate(string $request): void
    {
        foreach (array_keys($this->rows()) as $id) {
            self::db()->update('mail_intent', ['record_id' => Uuid::v7()->toRfc4122()], ['id' => $id]);
        }
        self::db()->executeStatement('DELETE FROM contact_activity WHERE contact_id = ?', [$request], [ParameterType::STRING]);
        self::db()->executeStatement('DELETE FROM contact_request WHERE id = ?', [$request], [ParameterType::STRING]);
        self::getContainer()->get(EntityManagerInterface::class)->clear();
    }

    private function deliver(string $id): void
    {
        MailWorker::handler(self::getContainer(), $this->server)(new SendMailIntent($id));
    }

    /** @param array<string, mixed> $body */
    private function send(string $method, string $path, array $body = []): \Symfony\Contracts\HttpClient\ResponseInterface
    {
        return $this->client->request($method, $path, 'GET' === $method ? [] : [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'],
            'body'    => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR),
        ]);
    }

    private function assertEmptied(string ...$ids): void
    {
        foreach ($ids as $id) {
            $row = $this->rows()[$id];
            self::assertSame([null, null, null, null], [$row['payload'], $row['subject'], $row['recipient_name'], $row['snapshot_path']]);
        }
    }

    /** @return array<string, array<string, mixed>> */
    private function rows(): array
    {
        return array_column(self::db()->fetchAllAssociative("SELECT * FROM mail_intent WHERE occasion = 'contact-assignment' ORDER BY id"), null, 'id');
    }

    /** @return array<string, string> every place in the database that still names the visitor */
    private function found(): array
    {
        $found = [];

        foreach (self::allTables(self::db()) as $table) {
            foreach (self::db()->iterateAssociative('SELECT * FROM ' . self::db()->quoteSingleIdentifier($table)) as $row) {
                foreach ($row as $column => $value) {
                    $text = \is_resource($value) ? (string) stream_get_contents($value) : (string) $value;

                    if (1 === preg_match('~zelda|quist~i', $text)) {
                        $found[$table . '.' . $column] = $text;
                    }
                }
            }
        }

        return $found;
    }
}
