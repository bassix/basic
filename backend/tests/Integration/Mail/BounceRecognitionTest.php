<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\BounceBatch;
use App\Core\Mail\Application\BounceMailbox;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailBounceCursors;
use App\Core\Mail\Application\MailDeliveryReports;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailProof;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\ProcessBounceReports;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntentId;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\NotificationRequest;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Doctrine\DBAL\Connection;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/**
 * The whole way with the ids the system makes itself (#2835): the outbox takes a mail, the worker sends it, and the headers of
 * the mail that really went out come back in a report in the form of three common mail servers.
 */
#[Group('critical')]
final class BounceRecognitionTest extends KernelTestCase
{
    private const string GHOST = 'ghost@example.org';
    private const string SITE = 'winter-bootsbau.de';

    private TestHandler $log;

    #[\Override]
    protected function setUp(): void
    {
        $this->log = new TestHandler();
        MailWorker::settings(self::getContainer());
        $account = MailAccount::create('Mailbox', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'bounce@example.com', 'password' => null], self::getContainer()->get(Clock::class)->now(), 'admin');
        $account->markVerified('imap');
        self::getContainer()->get(MailAccounts::class)->save($account);
    }

    /** @return iterable<string, array{string, string, string}> both forms of the Message-ID: a mail before the update has the old one (#3057) */
    public static function servers(): iterable
    {
        foreach (['new form' => self::SITE, 'old form' => 'example.com'] as $form => $domain) {
            yield 'Postfix, ' . $form => ['postfix', '5.1.1', $domain];

            yield 'Exchange, ' . $form => ['exchange', '5.1.10', $domain];

            yield 'Google, ' . $form => ['google', '5.1.1', $domain];
        }
    }

    #[DataProvider('servers')]
    public function testReportsAboutOrdinaryMailsAreRecordedAndTheSecondBlocksTheAddress(string $server, string $status, string $domain): void
    {
        [$first, $firstHeaders] = $this->sent(self::GHOST, domain: $domain);
        [$second, $secondHeaders] = $this->sent(self::GHOST, domain: $domain);
        self::assertStringContainsString('Message-ID: <' . $first . '@' . (self::SITE === $domain ? $domain : 'basic.invalid') . '>', (string) $firstHeaders);

        self::assertSame(['matched' => 1, 'unmatched' => 0, 'blocked' => 0, 'safetyStop' => false], $this->read([$this->report($server, $first, $firstHeaders)]));
        self::assertSame(['bounced:' . $status], $this->delivery($first));
        self::assertFalse($this->blocked(self::GHOST), 'One report blocks nothing.');

        self::assertSame(['matched' => 1, 'unmatched' => 0, 'blocked' => 1, 'safetyStop' => false], $this->read([$this->report($server, $second, $secondHeaders)]));
        self::assertTrue($this->blocked(self::GHOST));
        self::assertSame([self::GHOST], self::getContainer()->get(Connection::class)->fetchFirstColumn('SELECT address FROM mail_suppression'), 'The outbox holds the mails to a visitor, so the list says who it is.');
        self::assertNull($this->sent(self::GHOST)[1], 'Nothing more is sent to this address.');
        self::assertFalse($this->log->hasWarningRecords());
    }

    public function testNewslettersThatComeBackTripTheSafetyStop(): void
    {
        $reports = [];

        foreach (range(1, ProcessBounceReports::BURST_MIN) as $i) {
            [$id, $headers] = $this->sent('ghost' . $i . '@example.org', 'newsletter');
            $reports[] = $this->report('postfix', $id, $headers, 'ghost' . $i . '@example.org');
        }
        self::assertFalse($this->read(\array_slice($reports, 1))['safetyStop']);
        self::assertTrue($this->read([$reports[0]])['safetyStop']);
        self::assertTrue(self::getContainer()->get(BulkMailHolds::class)->isHeld());
    }

    /**
     * The id of a published comment is public, and the address for its notice is easy to guess: that is all the id of the
     * notice is made of. Whoever knows it must not be able to stop the mails to this address.
     */
    public function testAnInventedReportWithARealIdBlocksNobody(): void
    {
        $reports = [];
        [$own, $ownHeaders] = $this->sent('visitor@example.org');
        $ownProof = 1 === preg_match('/^' . MailProof::HEADER . ': (\S+)/m', (string) $ownHeaders, $match) ? $match[1] : self::fail('Every mail carries the mark.');

        foreach (['', MailProof::HEADER . ': ' . str_repeat('0', 32), MailProof::HEADER . ': ' . $ownProof] as $mark) {
            $comment = Uuid::v7()->toRfc4122();
            [$real] = $this->sent('moderation@example.org', 'comment-notification', 'operator', $comment);
            $guessed = MailIntentId::derive('comment-notification', $comment, 'operator', 'moderation@example.org');
            self::assertSame($real, $guessed);

            // The domain of the site is no secret either. This notice was not even sent, so no Message-ID is known for it.
            foreach (["Message-ID: <{$guessed}@basic.invalid>\nX-Basic-Intent: {$guessed}\n", 'Message-ID: <' . $guessed . '@' . self::SITE . ">\n"] as $named) {
                $reports[] = $this->report('postfix', $guessed, trim($named . $mark), 'moderation@example.org');
            }
        }
        // Somebody turns the report about a mail they got themselves into one about somebody else.
        $reports[] = $this->report('postfix', $own, $ownHeaders, 'moderation@example.org');

        self::assertSame(['matched' => 0, 'unmatched' => 7, 'blocked' => 0, 'safetyStop' => false], $this->read($reports));
        self::assertSame([], self::getContainer()->get(Connection::class)->fetchFirstColumn('SELECT id FROM mail_delivery_report'));
        self::assertFalse($this->blocked('moderation@example.org'));
        self::assertSame([['other_mail' => 3, 'other_recipient' => 1, 'unproven' => 3]], $this->warnings());
    }

    public function testWhatBelongsToNoMailIsCountedInTheLogWithoutAnAddress(): void
    {
        [$id, $headers] = $this->sent(self::GHOST);
        $gone = Uuid::v7()->toRfc4122();
        $foreign = $this->report('exchange', $id, 'Message-ID: <a-letter@example.com>');
        $this->read([
            "From: somebody@example.org\nSubject: A question\n\nAction: failed\nHello.",
            str_replace('Action: failed', 'Action: relayed', $this->report('postfix', $id, $headers)),
            $foreign,
            str_replace($id, $gone, $this->report('google', $id, str_replace((string) $id, $gone, (string) preg_replace('/^' . MailProof::HEADER . ': \S+/m', MailProof::HEADER . ': ' . self::getContainer()->get(MailProof::class)->of($gone), (string) $headers)))),
            $this->report('postfix', $id, $headers) . "\nFinal-Recipient: rfc822; second@example.org\n",
        ]);

        self::assertSame([['other_mail' => 1, 'unknown_mail' => 1, 'unreadable' => 1]], $this->warnings());
        self::assertSame([], $this->delivery($id));

        foreach ($this->log->getRecords() as $record) {
            self::assertStringNotContainsString('@', json_encode([$record->message, $record->context], \JSON_THROW_ON_ERROR));
        }
    }

    /** A server may return the mark and the Message-ID and drop the rest. Then the Message-ID has to be the one that went out. */
    #[DataProvider('forms')]
    public function testAReportWithTheMessageIdAloneIsMatchedByTheWholeOfIt(string $domain, string $sent, string $other): void
    {
        [$id, $headers] = $this->sent(self::GHOST, domain: $domain);
        $all = (string) $headers;
        $headers = (string) preg_replace('/^X-Basic-Intent: .*\R/m', '', $all);
        self::assertStringNotContainsString('X-Basic-Intent', $headers);
        // The right id and the right mark beside it do not make up for a wrong Message-ID.
        $reports = array_map(fn (string $returned): string => str_replace($id . '@' . $sent, $id . '@' . $other, $this->report('postfix', $id, $returned)), [$headers, $all]);

        self::assertSame(2, $this->read($reports)['unmatched']);
        self::assertSame([['other_mail' => 2]], $this->warnings());
        self::assertSame(1, $this->read([$this->report('postfix', $id, $headers)])['matched']);
        self::assertSame(['bounced:5.1.1'], $this->delivery($id));
    }

    /**
     * Amazon SES and other relays give a mail a Message-ID of their own. The mark stands only in the mail itself, so whoever
     * returns it had this mail, and it holds for its own recipient only.
     */
    public function testAMessageIdThatARelayReplacedCountsWithTheMarkOfTheMail(): void
    {
        [$id, $headers] = $this->sent(self::GHOST);
        [$other, $otherHeaders] = $this->sent('visitor@example.org');
        $replaced = static fn (string $by): string => (string) preg_replace('/^Message-ID: \S+/m', 'Message-ID: ' . $by, (string) $headers);
        $foreign = '<010f0191-relay-000000@eu-central-1.relay.example.net>';
        $mark = static fn (?string $of): string => 1 === preg_match('/^' . MailProof::HEADER . ': \S+/m', (string) $of, $match) ? $match[0] : self::fail('Every mail carries the mark.');

        // Two names of a relay, or one beside ours, are two different ones, even with the right mark.
        $two = static fn (string $status, string $report): string => str_replace("\nReporting-MTA:", "\nX-Original-Message-ID: " . $status . "\nReporting-MTA:", $report);

        self::assertSame(9, $this->read([
            // More than one identifier in one field: with a bracket and without, and twice without.
            $this->report('postfix', $id, $replaced('<' . $id . '@' . self::SITE . '> ' . $id . '@basic.invalid')),
            $this->report('postfix', $id, $replaced('first@relay.example.net second@relay.example.net')),
            $two('<first@relay.example.net>', $this->report('postfix', $id, $replaced($foreign))),
            $two('<' . $id . '@' . self::SITE . '>', $this->report('postfix', $id, $replaced($foreign))),
            // Ours, but of another mail or at another site: a conflict, whatever the mark says.
            $this->report('postfix', $id, $replaced('<' . $other . '@' . self::SITE . '>')),
            $this->report('postfix', $id, $replaced('<' . $id . '@other-site.de>')),
            // The mark of another mail, and none.
            $this->report('postfix', $id, str_replace($mark($headers), $mark($otherHeaders), $replaced($foreign))),
            $this->report('postfix', $id, str_replace($mark($headers), 'X-Other: 1', $replaced($foreign))),
            // The right mark, but a report about somebody else.
            $this->report('postfix', $id, $replaced($foreign), 'visitor@example.org'),
        ])['unmatched']);
        self::assertSame([], $this->delivery($id));
        self::assertSame([0, 0], array_map(static fn (string $table): int => (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM ' . $table), ['mail_delivery_report', 'mail_suppression']));
        self::assertFalse($this->log->hasInfoThatContains('a relay replaced the Message-ID'));
        self::assertSame(5, $this->warnings()[0]['unreadable'] ?? 0, 'What names two is logged as unreadable.');

        self::assertSame(1, $this->read([$this->report('postfix', $id, $replaced($foreign))])['matched']);
        self::assertSame(['bounced:5.1.1'], $this->delivery($id));
        self::assertTrue($this->log->hasInfoThatContains('a relay replaced the Message-ID'));
    }

    /** Before the update the outbox noted no Message-ID for account mails and newsletters: these had the old form and no other. */
    public function testAMailWithoutAStoredMessageIdIsMatchedByTheOldFormOnly(): void
    {
        [$id, $headers] = $this->sent(self::GHOST, domain: 'example.com');
        self::getContainer()->get(Connection::class)->update('mail_intent', ['message_id' => null], ['id' => $id]);
        self::getContainer()->get('doctrine.orm.entity_manager')->clear();
        $report = $this->report('postfix', $id, (string) preg_replace('/^X-Basic-Intent: .*\R/m', '', (string) $headers));

        self::assertSame(1, $this->read([str_replace('@basic.invalid', '@' . self::SITE, $report)])['unmatched']);
        self::assertSame([['other_mail' => 1]], $this->warnings());
        self::assertSame(1, $this->read([$report])['matched']);
        self::assertSame(['bounced:5.1.1'], $this->delivery($id));
    }

    /** @return iterable<string, array{string, string, string}> */
    public static function forms(): iterable
    {
        yield 'new form' => [self::SITE, self::SITE, 'other-site.de'];

        yield 'old form' => ['example.com', 'basic.invalid', self::SITE];

        // Everybody knows the old ending, so it must not stand in for the domain that really went out.
        yield 'new form with the old ending' => [self::SITE, self::SITE, 'basic.invalid'];
    }

    /** People write from the same domain, and some mail programs put a UUID into their Message-ID as well. */
    public function testTheLogTellsAMailOfThisSiteFromALetterWithAUuid(): void
    {
        [$id] = $this->sent(self::GHOST);
        [$other] = $this->sent('visitor@example.org');
        $otherProof = self::getContainer()->get(MailProof::class)->of($other);
        $letter = '<' . Uuid::v4()->toRfc4122() . '@' . self::SITE . '>';
        $twoRecipients = "\nFinal-Recipient: rfc822; second@example.org\n";
        $nameless = 'Subject: Hello';
        $this->read([
            $this->report('google', $id, 'Message-ID: ' . $letter),
            $this->report('google', $id, 'Message-ID: ' . $letter) . $twoRecipients,
            $this->report('google', $id, $nameless) . $twoRecipients,
            $this->report('postfix', $id, 'Message-ID: <' . $id . '@' . self::SITE . '>'),
            $this->report('postfix', $id, 'Message-ID: <' . $id . '@' . self::SITE . ">\n" . MailProof::HEADER . ': ' . $otherProof),
        ]);

        self::assertSame([['other_mail' => 2, 'unproven' => 2, 'unreadable' => 1]], $this->warnings());
        self::assertSame([], $this->delivery($id));
        self::assertFalse($this->blocked(self::GHOST));
    }

    /** @return array{string, ?string} the id the outbox gave, and the headers of the mail that went out, null when none did */
    private function sent(string $address, string $occasion = 'contact-confirmation', string $role = 'visitor', ?string $record = null, string $domain = self::SITE): array
    {
        $container = self::getContainer();
        $fields = match ($occasion) {
            'newsletter'           => ['name' => 'Ada', 'subject' => 'Hello', 'markdown' => 'Hi', 'unsubscribeUrl' => 'https://example.com/unsubscribe/abc'],
            'comment-notification' => ['post' => 'A post', 'name' => 'Ada', 'message' => 'Hi', 'path' => '/admin/comments/1'],
            default                => [],
        };
        $id = $container->get(MailDispatcher::class)->dispatch(new NotificationRequest($occasion, $record ?? Uuid::v7()->toRfc4122(), $role, $address, 'en', new BrandingSnapshot('Example Site', 'en', ['en', 'de']), $fields));
        self::assertSame('5', $id[14], 'An id the system derived.');
        $db = $container->get(Connection::class);
        $payload = json_decode((string) $db->fetchOne('SELECT payload FROM mail_intent WHERE id = ?', [$id]), true, flags: \JSON_THROW_ON_ERROR);
        self::assertIsArray($payload);
        $payload['sender']['from'] = 'noreply@' . $domain;
        $db->update('mail_intent', ['payload' => json_encode($payload, \JSON_THROW_ON_ERROR)], ['id' => $id]);
        $container->get('doctrine.orm.entity_manager')->clear();
        $server = new RecordingTransport();
        MailWorker::handler($container, $server)(new SendMailIntent($id));

        return [$id, [] === $server->accepted ? null : explode("\r\n\r\n", $server->accepted[0]->toString(), 2)[0]];
    }

    private function report(string $server, string $id, ?string $headers, string $recipient = self::GHOST): string
    {
        return strtr((string) file_get_contents(\dirname(__DIR__, 2) . '/Fixtures/bounces/' . $server . '.eml'), [
            '{{report}}'    => bin2hex(random_bytes(8)),
            '{{message}}'   => 1 === preg_match('/^Message-ID: (\S+)/m', (string) $headers, $match) ? $match[1] : '<' . $id . '@' . self::SITE . '>',
            '{{recipient}}' => $recipient,
            '{{headers}}'   => str_replace("\r\n", "\n", $headers ?? self::fail('No mail went out.')),
        ]);
    }

    /**
     * @param list<string> $reports
     *
     * @return array{matched: int, unmatched: int, blocked: int, safetyStop: bool}
     */
    private function read(array $reports): array
    {
        $container = self::getContainer();
        $mailbox = self::createStub(BounceMailbox::class);
        $mailbox->method('read')->willReturnCallback(static fn (MailAccount $account, ?int $validity, int $after): BounceBatch => new BounceBatch(7, array_combine(range($after + 1, $after + \count($reports)), $reports), $after + \count($reports), false, false));

        return new ProcessBounceReports($container->get(MailAccounts::class), $mailbox, $container->get(MailIntents::class), $container->get(MailDeliveryReports::class), $container->get(MailSuppressions::class), new DsnParser(), $container->get(MailBounceCursors::class), $container->get(BulkMailHolds::class), $container->get(Clock::class), new Logger('bounces', [$this->log]), $container->get(ForgetMailRecords::class), $container->get(MailProof::class))->run() ?? self::fail('The mailbox is verified.');
    }

    private function blocked(string $address): bool
    {
        return self::getContainer()->get(MailSuppressions::class)->isSuppressed($address);
    }

    /** @return list<array<mixed>> */
    private function warnings(): array
    {
        return array_values(array_map(static fn (LogRecord $record): array => $record->context, array_filter($this->log->getRecords(), static fn (LogRecord $record): bool => 'WARNING' === $record->level->getName())));
    }

    /** @return list<string> */
    private function delivery(string $id): array
    {
        $rows = self::getContainer()->get(Connection::class)->fetchAllAssociative("SELECT state, reason FROM mail_event WHERE intent_id = ? AND dimension = 'delivery' ORDER BY id", [$id]);

        return array_map(static fn (array $row): string => $row['state'] . ':' . $row['reason'], $rows);
    }
}
