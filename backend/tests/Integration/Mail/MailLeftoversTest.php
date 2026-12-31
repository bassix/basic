<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Contact\Infrastructure\AssignmentNotices;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Application\SweepLeftovers;
use App\Core\Mail\Infrastructure\Messenger\FailedMailErrors;
use App\Core\Mail\Infrastructure\Scheduler\ForgetBlockedAddresses;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Tests\Support\SampleRows;
use Doctrine\DBAL\Connection;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Mailer\Exception\UnexpectedResponseException;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\Stamp\ErrorDetailsStamp;
use Symfony\Component\Messenger\Transport\Serialization\SerializerInterface;

/** One entry that cannot be cleaned stops no other one, whatever it is, and every run says that something is left (#2827). */
#[Group('critical')]
final class MailLeftoversTest extends KernelTestCase
{
    use SampleRows;

    private TestHandler $log;

    private SweepLeftovers $sweep;

    #[\Override]
    protected function setUp(): void
    {
        $this->log = new TestHandler();
        $this->sweep = new SweepLeftovers(self::getContainer()->get(IsolatedTransaction::class), new Logger('sweep', [$this->log]));
    }

    public function testAnEntryOfTheQueueThatCannotBeReadStopsNoOther(): void
    {
        $serializer = self::getContainer()->get(SerializerInterface::class);
        $refusal = new UnrecoverableMessageHandlingException('Mail intent failed after 3 rejected attempts.', 550, new UnexpectedResponseException('550 forwarded to <"Zelda Quist"@example.org>', 550));
        $old = $serializer->encode(new Envelope(new SendMailIntent('019a0000-0000-7000-8000-000000000001'), [ErrorDetailsStamp::create($refusal)]))['body'];
        $db = self::getContainer()->get(Connection::class);

        foreach (['no envelope', $old, 'O:8:\"stdClass\":0:{}', '', $old] as $body) {
            $db->insert('messenger_messages', ['body' => $body, 'headers' => '[]', 'queue_name' => 'failed', 'created_at' => '2031-03-01 10:00:00', 'available_at' => '2031-03-01 10:00:00']);
        }
        $ids = array_map(strval(...), $db->fetchFirstColumn('SELECT id FROM messenger_messages ORDER BY id'));

        $this->leaves(new FailedMailErrors($db, $serializer, $this->sweep), [$ids[0], $ids[2], $ids[3]], '3 of 5');
        $bodies = $db->fetchFirstColumn('SELECT body FROM messenger_messages ORDER BY id');
        self::assertSame(['no envelope', 'O:8:\"stdClass\":0:{}', ''], [$bodies[0], $bodies[2], $bodies[3]], 'What cannot be read stays for the operator.');
        self::assertDoesNotMatchRegularExpression('~zelda|quist~i', $bodies[1] . $bodies[4]);
        self::assertStringContainsString('UnexpectedResponseException', $bodies[1]);
    }

    /** @return iterable<string, array{string}> */
    public static function notices(): iterable
    {
        yield 'comments' => ['comment-notification'];

        yield 'assigned requests' => ['contact-assignment'];
    }

    #[DataProvider('notices')]
    public function testANoticeThatCannotBeEmptiedStopsNoOther(string $occasion): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $records = [];

        foreach ([1, 2, 3] as $number) {
            $records[] = (string) self::sample($db, 'mail_intent', ['occasion' => $occasion, 'role' => 'operator', 'status' => 'queued', 'payload' => '{"name":"Zelda Quist"}', 'snapshot_path' => null, 'content_pruned_at' => null])['record_id'];
        }
        sort($records);
        $mails = $this->refusing($records[1]);
        $task = 'contact-assignment' === $occasion
            ? new AssignmentNotices($db, $c->get(MailHistory::class), $mails, $this->sweep, $c->get(FieldSealer::class))
            : new CommentNotices($db, $c->get(MailHistory::class), $mails, $this->sweep);

        $this->leaves($task, [$records[1]], '1 of 3');
        self::assertSame([$records[1]], $db->fetchFirstColumn('SELECT record_id FROM mail_intent WHERE payload IS NOT NULL'));
    }

    public function testABlockThatCannotLoseItsAddressStopsNoOther(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $blocks = [];

        foreach (['ada', 'zelda', 'yves'] as $name) {
            $blocks[$name . '@example.org'] = (string) self::sample($db, 'mail_suppression', ['address' => $name . '@example.org', 'lifted_at' => null, 'lifted_by' => null])['id'];
        }
        $this->leaves(new ForgetBlockedAddresses($c->get(MailSuppressions::class), $c->get(NameBlockedAddresses::class), $this->refusing('zelda@example.org'), $this->sweep), [$blocks['zelda@example.org']], '1 of 3');
        self::assertSame(['zelda@example.org'], $db->fetchFirstColumn("SELECT address FROM mail_suppression WHERE address NOT LIKE 'anonymized:%'"));
    }

    /**
     * @param list<string>     $left
     * @param non-empty-string $count
     */
    private function leaves(MailLeftovers $task, array $left, string $count): void
    {
        try {
            $task();
            self::fail('Something is left.');
        } catch (\RuntimeException $end) {
            self::assertStringStartsWith($count, $end->getMessage());
        }
        self::assertEqualsCanonicalizing($left, array_map(static fn (LogRecord $record): mixed => $record->context['id'], $this->log->getRecords()));

        foreach ($this->log->getRecords() as $record) {
            self::assertDoesNotMatchRegularExpression('~zelda|quist|@~i', json_encode([$record->message, $record->context], \JSON_THROW_ON_ERROR) . $end->getMessage());
        }
    }

    /** The real one, but for one record or address the database refuses a statement in the middle of the work. */
    private function refusing(string $one): ForgetMailRecords
    {
        return new readonly class(self::getContainer()->get(ForgetMailRecords::class), self::getContainer()->get(Connection::class), $one) implements ForgetMailRecords {
            public function __construct(private ForgetMailRecords $mails, private Connection $db, private string $one)
            {
            }

            public function finishPendingErasures(): void
            {
                $this->mails->finishPendingErasures();
            }

            public function forgetAccount(string $accountId, bool $filesNow = true): void
            {
                $this->mails->forgetAccount($accountId, $filesNow);
            }

            public function forgetAddressesWithoutReason(array $addresses): void
            {
                $this->mails->forgetAddressesWithoutReason($addresses);
                array_map($this->fail(...), $addresses);
            }

            public function forget(string $occasion, array $recordIds, bool $keepRecipient = false, bool $filesNow = true): void
            {
                $this->mails->forget($occasion, $recordIds, $keepRecipient, $filesNow);

                foreach ($recordIds as $recordId) {
                    $this->fail($recordId);
                }
            }

            private function fail(string $what): void
            {
                if ($this->one === $what) {
                    $this->db->executeStatement('DELETE FROM a_table_that_does_not_exist');
                }
            }
        };
    }
}
