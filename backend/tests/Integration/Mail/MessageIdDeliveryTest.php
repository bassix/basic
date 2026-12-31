<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\AcceptedMailReferenceLookup;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\WorkerCrashed;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Mime\RawMessage;

/** The Message-ID of the mails that really go out (#3057): the site in it, the same one at every try, and found again in both forms. */
#[Group('critical')]
final class MessageIdDeliveryTest extends KernelTestCase
{
    private const string SITE = 'winter-bootsbau.de';

    private string $visitor;

    #[\Override]
    protected function setUp(): void
    {
        // The id of the mail comes from the recipient, and the prepared files stay on the disk: each test has its own.
        $this->visitor = 'visitor-' . bin2hex(random_bytes(6)) . '@example.net';
        MailWorker::settings(self::getContainer());
    }

    #[\Override]
    protected function tearDown(): void
    {
        foreach ($this->db()->fetchFirstColumn('SELECT snapshot_path FROM mail_intent WHERE address = ? AND snapshot_path IS NOT NULL', [$this->visitor]) as $path) {
            self::getContainer()->get(MailSnapshotStore::class)->deletePath((string) $path);
        }
        parent::tearDown();
    }

    /** @return iterable<string, array{string, array<string, string>}> */
    public static function mails(): iterable
    {
        yield 'contact' => ['contact-confirmation', []];

        yield 'newsletter' => ['newsletter', ['name' => 'Ada', 'subject' => 'Hello', 'markdown' => 'Hi', 'unsubscribeUrl' => 'https://winter-bootsbau.de/unsubscribe/abc']];

        yield 'account' => ['account-closed', []];
    }

    /** @param array<string, string> $fields */
    #[DataProvider('mails')]
    public function testEveryMailNamesTheDomainOfItsSenderAndTheOutboxKnowsIt(string $occasion, array $fields): void
    {
        $message = $this->queue($occasion, $fields);
        $server = new RecordingTransport();
        MailWorker::handler(self::getContainer(), $server)($message);

        self::assertSame(['<' . $message->intentId . '@' . self::SITE . '>'], array_map($this->messageId(...), $server->accepted));
        self::assertSame('<' . $message->intentId . '@' . self::SITE . '>', $this->intent($message)->messageId());
    }

    /**
     * The first try may have arrived. A receiver recognises the second one as the same mail only by its Message-ID.
     *
     * @param array<string, string> $fields
     */
    #[DataProvider('mails')]
    public function testASecondTryKeepsTheMessageIdWhenTheSenderChanged(string $occasion, array $fields): void
    {
        $message = $this->queue($occasion, $fields);
        [$clock, $server] = [new MutableClock(), new RecordingTransport([RecordingTransport::CRASH, RecordingTransport::ACCEPT])];
        $worker = MailWorker::handler(self::getContainer(), $server, clock: $clock);
        $this->crash($worker, $message);
        $this->sender($message, self::SITE, 'other-site.de');
        $clock->advance(600);
        $worker($message);

        self::assertCount(2, $server->accepted);
        self::assertSame(array_fill(0, 2, '<' . $message->intentId . '@' . self::SITE . '>'), array_map($this->messageId(...), $server->accepted));
    }

    public function testAnAccountMailThatAnOlderVersionTriedKeepsItsOldMessageId(): void
    {
        $message = $this->queue('account-closed', []);
        $this->db()->update('mail_intent', ['subject' => 'Tried before the update', 'attempts' => 1], ['id' => $message->intentId]);
        $server = new RecordingTransport();
        MailWorker::handler(self::getContainer(), $server)($message);

        self::assertSame(['<' . $message->intentId . '@basic.invalid>'], array_map($this->messageId(...), $server->accepted));
        self::assertSame('<' . $message->intentId . '@basic.invalid>', $this->intent($message)->messageId());
    }

    /** The worker of an older version died after it wrote the files and before the outbox knew them. */
    public function testAPreparedFileOfAnOlderVersionIsSentAsItIs(): void
    {
        $message = $this->queue('contact-confirmation', []);
        $path = $this->prepared($message);
        $old = str_replace($message->intentId . '@' . self::SITE, $message->intentId . '@basic.invalid', (string) file_get_contents($path));
        file_put_contents($path, $old);
        $sidecar = json_decode((string) file_get_contents($path . '.json'), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($sidecar);
        file_put_contents($path . '.json', json_encode(['sha256' => hash('sha256', $old), 'headers' => explode("\r\n\r\n", $old, 2)[0]] + $sidecar, \JSON_THROW_ON_ERROR));
        $server = new RecordingTransport();
        MailWorker::handler(self::getContainer(), $server)($message);

        self::assertSame(['<' . $message->intentId . '@basic.invalid>'], array_map($this->messageId(...), $server->accepted));
        self::assertSame('<' . $message->intentId . '@basic.invalid>', $this->intent($message)->messageId());
    }

    /** An answer names the mail it belongs to. The id alone is not enough: the whole Message-ID has to be the one that went out. */
    #[DataProvider('domains')]
    public function testAnAnswerFindsItsMailByTheWholeMessageIdOnly(string $domain, string $other): void
    {
        $message = $this->queue('contact-confirmation', [], $domain);
        MailWorker::handler(self::getContainer(), new RecordingTransport())($message);
        $sent = '@' . ('example.org' === $domain ? 'basic.invalid' : $domain) . '>';
        $lookup = self::getContainer()->get(AcceptedMailReferenceLookup::class);

        self::assertSame($this->visitor, $lookup->byMessageId('<' . $message->intentId . $sent, ['contact-confirmation'])?->address);
        self::assertNull($lookup->byMessageId('<' . $message->intentId . '@' . $other . '>', ['contact-confirmation']));
    }

    /** @return iterable<string, array{string, string}> */
    public static function domains(): iterable
    {
        yield 'new form' => [self::SITE, 'basic.invalid'];

        yield 'old form' => ['example.org', self::SITE];
    }

    /** @param array<string, string> $fields */
    private function queue(string $occasion, array $fields, string $domain = self::SITE): SendMailIntent
    {
        $message = MailWorker::queue(self::getContainer(), $this->visitor, 'visitor', $fields, null, occasion: $occasion);
        $this->sender($message, 'example.com', $domain);

        return $message;
    }

    private function sender(SendMailIntent $message, string $from, string $to): void
    {
        $payload = json_decode((string) $this->db()->fetchOne('SELECT payload FROM mail_intent WHERE id = ?', [$message->intentId]), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);
        self::assertSame('noreply@' . $from, $payload['sender']['from']);
        $payload['sender']['from'] = 'noreply@' . $to;
        $this->db()->update('mail_intent', ['payload' => json_encode($payload, \JSON_THROW_ON_ERROR)], ['id' => $message->intentId]);
        self::getContainer()->get('doctrine.orm.entity_manager')->clear();
    }

    /** Sends the mail once, takes the file and gives the mail back as if the outbox had never heard of it. */
    private function prepared(SendMailIntent $message): string
    {
        $row = $this->db()->fetchAssociative('SELECT * FROM mail_intent WHERE id = ?', [$message->intentId]);
        self::assertIsArray($row);
        $worker = MailWorker::handler(self::getContainer(), new RecordingTransport([RecordingTransport::CRASH]), clock: new MutableClock());
        $this->crash($worker, $message);
        $path = self::getContainer()->getParameter('app.mail_dir') . '/' . $this->intent($message)->snapshotPath();
        self::assertFileExists($path);
        $this->db()->update('mail_intent', array_intersect_key($row, array_flip(['status', 'claimed_at', 'claimed_by', 'snapshot_path', 'snapshot_sha256', 'snapshot_sidecar_sha256', 'snapshot_size', 'message_id', 'subject'])), ['id' => $message->intentId]);
        self::getContainer()->get('doctrine.orm.entity_manager')->clear();

        return $path;
    }

    private function crash(callable $worker, SendMailIntent $message): void
    {
        try {
            $worker($message);
            self::fail('The worker has to die after the server took the mail.');
        } catch (WorkerCrashed) {
        }
    }

    private function messageId(RawMessage $mail): string
    {
        return 1 === preg_match('/^Message-ID: (\S+)\r$/m', explode("\r\n\r\n", $mail->toString(), 2)[0] . "\r", $match) ? $match[1] : self::fail('Every mail has a Message-ID.');
    }

    private function intent(SendMailIntent $message): MailIntent
    {
        return MailWorker::intent(self::getContainer(), $message);
    }

    private function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }
}
