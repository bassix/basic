<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Domain\MailIntentStatus;
use App\Tests\Support\BrokenLockStore;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\WorkerCrashed;
use Doctrine\DBAL\Connection;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;

/**
 * R-95-18 and R-95-12 on the selected engine: the budget from Settings is charged atomically with the first claim and
 * exactly once per intent. The intent above the budget stays queued and goes out when the window frees; a crash after
 * the claim plus the takeover, two racing workers, retries and a manual restart all charge once; missing settings and a
 * failing budget lock keep intents queued without a send or a charge (fail closed).
 */
#[Group('critical')]
final class MailBudgetTest extends KernelTestCase
{
    public function testRegistrationHasAFiftyMailCapWithinTheSharedBudgetWithoutBlockingOtherOccasions(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 100);
        $intents = $container->get(\App\Core\Mail\Application\MailIntents::class);
        $now = new \App\Tests\Support\FixedClock()->now();
        $last = null;

        for ($i = 0; $i < 51; ++$i) {
            $message = MailWorker::queue($container, 'customer' . $i . '@example.org', 'customer', occasion: 'account-exists');
            $claimed = $intents->claim($message->intentId, 'registration-worker', $now, 60, 100);

            if ($i < 50) {
                self::assertNotNull($claimed);
            } else {
                self::assertNull($claimed);
                $last = $message;
            }
        }
        self::assertSame(50, $this->charged());
        $ordinary = MailWorker::queue($container, 'contact@example.org');
        self::assertNotNull($intents->claim($ordinary->intentId, 'other-worker', $now, 60, 100));
        self::assertSame(51, $this->charged());
        self::assertNotNull($last);
        self::assertNotNull($intents->claim($last->intentId, 'registration-worker', $now->modify('+3601 seconds'), 60, 100));
    }

    public function testTheIntentAboveTheBudgetStaysQueuedAndIsSentWhenTheWindowFrees(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 2);
        $clock = new MutableClock();
        $server = new RecordingTransport();
        $worker = MailWorker::handler($container, $server, 'worker-a', $clock);
        $messages = [MailWorker::queue($container, 'a@example.com'), MailWorker::queue($container, 'b@example.com'), MailWorker::queue($container, 'c@example.com')];

        foreach ($messages as $message) {
            $worker($message);
        }

        self::assertCount(2, $server->accepted);
        self::assertSame(2, $this->charged());
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $messages[1])->status());
        $third = MailWorker::intent($container, $messages[2]);
        self::assertSame(MailIntentStatus::Queued, $third->status());
        self::assertNull($third->claimedBy(), 'Above the budget the intent is not claimed.');
        self::assertFalse($third->isBudgeted());
        $queue = $this->connection()->fetchAllAssociative('SELECT body, available_at FROM messenger_messages');
        self::assertCount(1, $queue);
        self::assertStringContainsString($messages[2]->intentId, (string) $queue[0]['body']);
        $availableAt = new \DateTimeImmutable((string) $queue[0]['available_at'])->getTimestamp();
        self::assertGreaterThan(time() + 3590, $availableAt, 'The copy waits until the oldest charge leaves the hour.');
        self::assertLessThanOrEqual(time() + 3601, $availableAt);

        $clock->advance(3599);
        $worker($messages[2]);
        self::assertSame(MailIntentStatus::Queued, MailWorker::intent($container, $messages[2])->status(), 'Still inside the window.');

        $clock->advance(2);
        $worker($messages[2]);
        self::assertCount(3, $server->accepted);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $messages[2])->status());
    }

    public function testACrashAfterTheClaimAndItsTakeoverChargeOneSlotInTotal(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 2);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::CRASH, RecordingTransport::ACCEPT]);
        $worker = MailWorker::handler($container, $server, 'worker-a', $clock);
        $first = MailWorker::queue($container, 'a@example.com');

        try {
            $worker($first);
            self::fail('The simulated crash must propagate.');
        } catch (WorkerCrashed) {
            $intent = MailWorker::intent($container, $first);
            self::assertSame(MailIntentStatus::Sending, $intent->status());
            self::assertTrue($intent->isBudgeted(), 'The charge is part of the claim, nothing can be lost in between.');
        }
        $clock->advance(600);
        MailWorker::handler($container, $server, 'worker-b', $clock)($first);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $first)->status());
        self::assertSame(1, $this->charged(), 'The takeover charged nothing.');

        $second = MailWorker::queue($container, 'b@example.com');
        $worker($second);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $second)->status(), 'The second slot was free.');
        $third = MailWorker::queue($container, 'c@example.com');
        $worker($third);
        self::assertSame(MailIntentStatus::Queued, MailWorker::intent($container, $third)->status());
        self::assertSame(2, $this->charged());
    }

    public function testTwoWorkersAndABudgetOfOneChargeOnce(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 1);
        $first = MailWorker::queue($container, 'a@example.com');
        $serverB = new RecordingTransport();
        $workerB = MailWorker::handler($container, $serverB, 'worker-b', ownEntityManager: true);
        // B races A on the first intent while A's message is on the wire.
        $serverA = new RecordingTransport([RecordingTransport::ACCEPT], null, static fn () => $workerB($first));
        $workerA = MailWorker::handler($container, $serverA, 'worker-a');

        $workerA($first);

        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $first)->status());
        self::assertCount(1, $serverA->accepted);
        self::assertCount(0, $serverB->accepted);
        self::assertSame(1, $this->charged(), 'The loser of the race took no slot.');
        $second = MailWorker::queue($container, 'b@example.com');
        $workerA($second);
        self::assertSame(MailIntentStatus::Queued, MailWorker::intent($container, $second)->status());
    }

    public function testARetryAndAManualRestartDoNotChargeAgain(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 1);
        $server = new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::ACCEPT]);
        $worker = MailWorker::handler($container, $server);
        $first = MailWorker::queue($container, 'a@example.com');

        foreach ([RecoverableMessageHandlingException::class, RecoverableMessageHandlingException::class, UnrecoverableMessageHandlingException::class] as $expected) {
            try {
                $worker($first);
                self::fail('Every send of the first intent is rejected.');
            } catch (RecoverableMessageHandlingException|UnrecoverableMessageHandlingException $exception) {
                self::assertInstanceOf($expected, $exception);
            }
        }
        $intent = MailWorker::intent($container, $first);
        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertTrue($intent->isBudgeted());
        self::assertSame(1, $this->charged(), 'Retries went out although the budget of one is used up, and charged nothing.');

        MailWorker::retryFromFailed($container, $first, $server);
        $worker($first);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $first)->status(), 'The restart sends without a new charge.');
        self::assertSame(1, $this->charged());

        $second = MailWorker::queue($container, 'b@example.com');
        $worker($second);
        self::assertSame(MailIntentStatus::Queued, MailWorker::intent($container, $second)->status(), 'A new intent waits for the next hour.');
    }

    public function testMissingSettingsKeepTheIntentQueued(): void
    {
        $container = self::getContainer();
        $server = new RecordingTransport();
        $message = MailWorker::queue($container);

        $before = time();
        MailWorker::handler($container, $server)($message);

        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status(), 'Without settings the budget is unknown: fail closed.');
        self::assertNull($intent->claimedBy());
        self::assertFalse($intent->isBudgeted());
        self::assertCount(0, $server->accepted);
        $queue = $this->connection()->fetchAllAssociative('SELECT available_at FROM messenger_messages');
        self::assertCount(1, $queue, 'The refusal released one delayed copy.');
        $availableAt = new \DateTimeImmutable((string) $queue[0]['available_at'])->getTimestamp();
        // Nothing was claimed, so there is no claim to wait out (#952): the next attempt comes about 30 s later, far below the claim timeout.
        self::assertGreaterThanOrEqual($before + 30, $availableAt, 'The copy waits at least the 30 s budget retry delay.');
        self::assertLessThan($before + 120, $availableAt, 'The copy does not wait for the claim timeout: nothing was claimed.');
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $released = 0;

        foreach ($handler->getRecords() as $record) {
            $released += 'Mail intent released.' === $record->message && 'budget_unavailable' === ($record->context['result'] ?? null) ? 1 : 0;
        }
        self::assertSame(1, $released);

        // The settings arrive: the same message goes out.
        MailWorker::settings($container);
        MailWorker::handler($container, $server)($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
    }

    /** @return iterable<string, array{0: bool}> */
    public static function brokenLockStores(): iterable
    {
        yield 'save fails' => [false];

        yield 'save and delete fail' => [true];
    }

    #[DataProvider('brokenLockStores')]
    public function testAFailingBudgetLockKeepsTheIntentQueuedWithoutSendOrCharge(bool $cleanupFails): void
    {
        $container = self::getContainer();
        MailWorker::settings($container, 25);
        $server = new RecordingTransport();
        $message = MailWorker::queue($container, 'canary-office@example.invalid');

        $before = time();
        MailWorker::handler($container, $server, locks: new LockFactory(new BrokenLockStore($cleanupFails)))($message);

        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status(), 'Lock store down: nothing is claimed (fail closed).');
        self::assertNull($intent->budgetedAt());
        self::assertNull($intent->claimedBy());
        self::assertSame(0, $intent->attempts());
        self::assertCount(0, $server->accepted, 'No SMTP send.');
        self::assertSame(0, $this->charged(), 'No charge.');
        $queue = $this->connection()->fetchAllAssociative('SELECT available_at FROM messenger_messages');
        self::assertCount(1, $queue, 'The intent is released as one delayed copy.');
        $availableAt = new \DateTimeImmutable((string) $queue[0]['available_at'])->getTimestamp();
        // Nothing was claimed, so there is no claim to wait out (#952): the next attempt comes about 30 s later, far below the claim timeout.
        self::assertGreaterThanOrEqual($before + 30, $availableAt, 'The copy waits at least the 30 s budget retry delay.');
        self::assertLessThan($before + 120, $availableAt, 'The copy does not wait for the claim timeout: nothing was claimed.');
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $log = '';
        $released = 0;

        foreach ($handler->getRecords() as $record) {
            $log .= $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR);
            $released += 'Mail intent released.' === $record->message && 'budget_unavailable' === ($record->context['result'] ?? null) ? 1 : 0;
        }
        self::assertSame(1, $released);
        self::assertStringNotContainsString('canary', $log, 'Neither the store error text nor the address reached the log.');

        // The store is back: the same message goes out.
        MailWorker::handler($container, $server)($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
        self::assertSame(1, $this->charged());
    }

    /** Charges of the last hour as the claim counts them. */
    private function charged(): int
    {
        return (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM mail_intent WHERE budgeted_at IS NOT NULL');
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
