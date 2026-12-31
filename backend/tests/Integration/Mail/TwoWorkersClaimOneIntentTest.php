<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Persistence\DoctrineMailIntents;
use App\Core\Mail\Infrastructure\Persistence\MailEventRecorder;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\WorkerCrashed;
use Doctrine\Common\EventManager;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * R-95-51 on the selected engine: two workers racing on one intent make exactly one SMTP send. The loser finds a valid
 * claim and releases its message with a delay (no attempt consumed), a message redelivered for an accepted intent is
 * acknowledged without a send, and neither a worker whose claim was taken over nor an observer of an expired claim can
 * overwrite the owner's result.
 */
#[Group('critical')]
#[Group('serial')]
final class TwoWorkersClaimOneIntentTest extends KernelTestCase
{
    public function testTwoHandlersRacingOnOneIntentSendOnce(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $dispatcher = $container->get(EventDispatcherInterface::class);
        self::assertInstanceOf(EventDispatcherInterface::class, $dispatcher);

        $serverB = new RecordingTransport([RecordingTransport::ACCEPT], $dispatcher);
        $workerB = MailWorker::handler($container, $serverB, 'worker-b', ownEntityManager: true);
        // Worker B receives the redelivered message while A's message is on the wire: the claim of A is still valid.
        $serverA = new RecordingTransport([RecordingTransport::ACCEPT], $dispatcher, static fn () => $workerB($message));
        $workerA = MailWorker::handler($container, $serverA, 'worker-a');

        $workerA($message);

        self::assertCount(1, $serverA->accepted, 'Worker A sends.');
        self::assertCount(0, $serverB->accepted, 'Worker B must not send while A holds a valid claim.');
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status());
        self::assertSame('worker-a', $intent->claimedBy());
        self::assertSame(0, $intent->attempts(), 'The release consumed no attempt.');
        self::assertSame(0, $intent->takeovers());
        self::assertNotNull($intent->acceptedAt());
        self::assertNull($intent->payload());

        $queue = $this->connection()->fetchAllAssociative('SELECT body, available_at FROM messenger_messages');
        self::assertCount(1, $queue, 'Worker B released its message as one delayed copy.');
        self::assertStringContainsString($message->intentId, (string) $queue[0]['body']);
        $availableAt = new \DateTimeImmutable((string) $queue[0]['available_at']);
        self::assertGreaterThan(time() + 500, $availableAt->getTimestamp(), 'The copy waits for the rest of the claim window (600 s).');

        // The delayed copy arrives for an accepted intent: acknowledged, nothing sent, nothing queued.
        $workerB($message);
        self::assertCount(0, $serverB->accepted);
        self::assertSame(1, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
    }

    public function testAStaleWorkerCannotOverwriteATakeover(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $serverB = new RecordingTransport();
        $workerB = MailWorker::handler($container, $serverB, 'worker-b', $clock, ownEntityManager: true);
        // Worker A hangs on the server until its claim expires; B takes over and succeeds; then A's server rejects.
        $serverA = new RecordingTransport([RecordingTransport::REJECT], null, static function () use ($clock, $workerB, $message): void {
            $clock->advance(600);
            $workerB($message);
        });
        $workerA = MailWorker::handler($container, $serverA, 'worker-a', $clock);

        $workerA($message);

        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status(), 'The takeover result stands.');
        self::assertSame('worker-b', $intent->claimedBy());
        self::assertSame(0, $intent->attempts(), 'The stale rejection was dropped, not written.');
        self::assertSame(1, $intent->takeovers());
        self::assertCount(1, $serverB->accepted);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'), 'A acknowledges its message: nothing to retry.');
    }

    public function testAnObserverOfAnExpiredClaimCannotTurnTheOwnersAcceptedIntoUnknown(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::CRASH]);
        $this->expectCrash(MailWorker::handler($container, $server, 'worker-a', $clock), $message);
        $clock->advance(600);
        $this->expectCrash(MailWorker::handler($container, $server, 'worker-b', $clock), $message);
        $clock->advance(600);

        // Worker C reads the expired claim of B (its own unit of work) while B is still finishing its send.
        $intents = $container->get(MailIntents::class);
        self::assertInstanceOf(MailIntents::class, $intents);
        $em = $container->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        $events = $em->getEventManager();
        self::assertInstanceOf(EventManager::class, $events);
        $locks = $container->get('app.limiter_lock_factory');
        self::assertInstanceOf(LockFactory::class, $locks);
        $bus = $container->get(MessageBusInterface::class);
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $recorder = $container->get(MailEventRecorder::class);
        self::assertInstanceOf(MailEventRecorder::class, $recorder);
        $observer = new DoctrineMailIntents(new EntityManager($em->getConnection(), $em->getConfiguration(), $events), $bus, $recorder, $container->get(\App\Core\Mail\Application\BulkMailPolicy::class), $locks);
        $stale = $observer->get($message->intentId);
        self::assertInstanceOf(MailIntent::class, $stale);
        self::assertSame('worker-b', $stale->claimedBy());
        $claimedByB = $stale->claimedAt();
        self::assertInstanceOf(\DateTimeImmutable::class, $claimedByB);

        // B completes first.
        $own = MailWorker::intent($container, $message);
        $own->accept($clock->now());
        self::assertTrue($intents->writeIfOwner($own, 'worker-b', $claimedByB));

        // C's write of `unknown` is conditional on the claim it observed: nothing happens, B's result stands.
        self::assertFalse($stale->claim('worker-c', $clock->now(), 600), 'The second expired claim turns the stale view unknown.');
        self::assertFalse($observer->writeIfOwner($stale, 'worker-b', $claimedByB));
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status());
        self::assertNotNull($intent->acceptedAt());
        self::assertNull($intent->failureReason());

        // And the full handler of C, arriving now, sends nothing.
        MailWorker::handler($container, $server, 'worker-c', $clock)($message);
        self::assertCount(2, $server->accepted);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
    }

    private function expectCrash(callable $worker, object $message): void
    {
        try {
            $worker($message);
            self::fail('The simulated crash must propagate so that the claim stays in place.');
        } catch (WorkerCrashed $crash) {
            self::assertSame('The worker died after the server accepted the message.', $crash->getMessage());
        }
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
