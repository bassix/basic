<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\FieldSealer;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\WorkerCrashed;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Twig\Environment;

/**
 * R-95-51, R-95-62 crash window with a controlled clock: the server accepts, the worker dies before `accepted`. Within
 * MAIL_CLAIM_TIMEOUT nobody sends; after it exactly one more send happens; a second expired claim makes the intent
 * `unknown` and nothing is sent again. A connection that breaks after the message was on the wire is bounded the same way.
 */
#[Group('critical')]
final class CrashWindowTest extends KernelTestCase
{
    private const int CLAIM_TIMEOUT = 600;

    public function testOneRetryAfterTheClaimTimeoutThenUnknown(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::CRASH]);
        $workerA = MailWorker::handler($container, $server, 'worker-a', $clock);
        $workerB = MailWorker::handler($container, $server, 'worker-b', $clock);

        $this->expectCrash($workerA, $message);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Sending, $intent->status());
        self::assertSame('worker-a', $intent->claimedBy());
        self::assertCount(1, $server->accepted, 'The server accepted the first message before the crash.');

        $clock->advance(self::CLAIM_TIMEOUT - 1);
        $workerB($message);
        self::assertCount(1, $server->accepted, 'Within the claim window nobody sends.');
        self::assertSame('worker-a', MailWorker::intent($container, $message)->claimedBy());

        $clock->advance(1);
        $this->expectCrash($workerB, $message);
        $intent = MailWorker::intent($container, $message);
        self::assertCount(2, $server->accepted, 'Exactly one retry after the claim timeout.');
        self::assertSame(MailIntentStatus::Sending, $intent->status());
        self::assertSame('worker-b', $intent->claimedBy());
        self::assertSame(1, $intent->takeovers());

        $clock->advance(self::CLAIM_TIMEOUT);
        $workerA($message);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Unknown, $intent->status(), 'The second expired claim is not sent again.');
        self::assertNotNull($intent->failureReason());
        self::assertCount(2, $server->accepted);

        $clock->advance(self::CLAIM_TIMEOUT);
        $workerB($message);
        self::assertSame(MailIntentStatus::Unknown, MailWorker::intent($container, $message)->status());
        self::assertCount(2, $server->accepted, 'Never a third send.');
    }

    public function testTheRetryAfterACrashCanSucceed(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::CRASH, RecordingTransport::ACCEPT]);
        $worker = MailWorker::handler($container, $server, 'worker-a', $clock);

        $this->expectCrash($worker, $message);
        $clock->advance(self::CLAIM_TIMEOUT);
        $worker($message);

        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status());
        self::assertSame(1, $intent->takeovers());
        self::assertSame(0, $intent->attempts(), 'A crash is not a rejected attempt.');
        self::assertCount(2, $server->accepted, 'The duplicate is limited to this one retry (R-95-51).');
    }

    public function testAnIntentCancelledWhileTheTakeoverRendersIsNotSentEvenWithAnUnchangedSubject(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::CRASH, RecordingTransport::ACCEPT]);
        $this->expectCrash(MailWorker::handler($container, $server, 'worker-a', $clock), $message);
        $clock->advance(self::CLAIM_TIMEOUT);

        // The takeover renders the very same subject; while it renders, the record is erased and the intent cancelled.
        $twig = $container->get('twig');
        self::assertInstanceOf(Environment::class, $twig);
        $em = $container->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);
        $cancel = static function () use ($em, $message): void {
            $em->createQuery('UPDATE ' . MailIntent::class . ' i SET i.status = :status, i.claimedBy = NULL, i.claimedAt = NULL, i.payload = NULL WHERE i.id = :id')
                ->setParameter('status', MailIntentStatus::Cancelled)->setParameter('id', $message->intentId)->execute();
        };
        $rendering = new class($twig->getLoader(), $cancel) extends Environment {
            public function __construct(\Twig\Loader\LoaderInterface $loader, private readonly \Closure $onRender)
            {
                parent::__construct($loader);
            }

            /** @param array<mixed> $context */
            public function render($name, array $context = []): string
            {
                ($this->onRender)();

                return parent::render($name, $context);
            }
        };

        foreach ($twig->getExtensions() as $extension) {
            if (!$rendering->hasExtension($extension::class)) {
                $rendering->addExtension($extension);
            }
        }
        $builder = new MailMessageBuilder($rendering, $container->get(FieldSealer::class));

        MailWorker::handler($container, $server, 'worker-b', $clock, builderOverride: $builder)($message);

        self::assertCount(1, $server->accepted, 'The cancelled intent is not sent again by the takeover.');
        self::assertSame(MailIntentStatus::Cancelled, MailWorker::intent($container, $message)->status());
    }

    public function testAnUncertainOutcomeIsBoundedLikeACrash(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $clock = new MutableClock();
        $server = new RecordingTransport([RecordingTransport::LOST, RecordingTransport::LOST, RecordingTransport::ACCEPT]);
        $worker = MailWorker::handler($container, $server, 'worker-a', $clock);

        $worker($message);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Sending, $intent->status(), 'The server may have accepted: the claim stays.');
        self::assertSame(0, $intent->attempts(), 'An uncertain outcome is not a rejected attempt.');
        self::assertCount(1, $server->accepted);
        $queue = $this->connection()->fetchAllAssociative('SELECT available_at FROM messenger_messages');
        self::assertCount(1, $queue, 'The message is released for the one takeover.');
        self::assertGreaterThan(time() + self::CLAIM_TIMEOUT - 2, new \DateTimeImmutable((string) $queue[0]['available_at'])->getTimestamp());

        $clock->advance(self::CLAIM_TIMEOUT);
        $worker($message);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(1, $intent->takeovers());
        self::assertCount(2, $server->accepted, 'Exactly one retry.');

        $clock->advance(self::CLAIM_TIMEOUT);
        $worker($message);
        self::assertSame(MailIntentStatus::Unknown, MailWorker::intent($container, $message)->status());
        self::assertCount(2, $server->accepted, 'Never a third send.');
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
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
}
