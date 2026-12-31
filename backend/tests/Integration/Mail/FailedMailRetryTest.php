<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\FieldSealer;
use App\Tests\Support\FakeSmtpServer;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SwitchableTransportFactory;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\AbstractLogger;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * AK-31-03 with the real worker on the selected engine: three rejected attempts end as `failed` with a reason code that
 * holds neither address nor server text, the message sits in the `failed` transport, and `messenger:failed:retry`
 * restarts the intent and queues the delivery anew on async, where it is accepted after exactly one send; repeated
 * rejection after a manual retry ends in the failure transport again. Only the failure transport restarts; a crash before
 * the failure-transport entry is recovered by the redelivery; a refused connection is a definite rejection; a failure
 * after the server accepted the message (real SMTP transport, reconnect refused) is an acceptance.
 */
#[Group('critical')]
final class FailedMailRetryTest extends KernelTestCase
{
    public function testThreeRejectionsFailTheIntentAndFailedRetryDeliversIt(): void
    {
        $kernel = self::bootKernel();
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container, 'canary-office@example.invalid');
        $bus = $container->get(MessageBusInterface::class);
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $bus->dispatch($message);
        $server = new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::ACCEPT]);
        $switch = $container->get(SwitchableTransportFactory::class);
        self::assertInstanceOf(SwitchableTransportFactory::class, $switch);
        $switch->use($server);

        // Two rejections through the handler (Messenger would wait 5 s and 20 s between them).
        $direct = MailWorker::handler($container, $server);

        foreach ([1, 2] as $attempt) {
            try {
                $direct($message);
                self::fail('A rejected send asks Messenger for a retry.');
            } catch (RecoverableMessageHandlingException) {
                self::assertSame($attempt, MailWorker::intent($container, $message)->attempts());
            }
        }
        self::assertSame(MailIntentStatus::Queued, MailWorker::intent($container, $message)->status());

        // The third one runs in the real worker: unrecoverable, so the message moves to the failure transport.
        $application = new Application($kernel);
        $application->setAutoExit(false);
        $consume = new CommandTester($application->find('messenger:consume'));
        self::assertSame(0, $consume->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertSame(3, $intent->attempts());
        self::assertSame('smtp_550', $intent->failureReason(), 'A reason code: no address, no server text, no DSN.');
        self::assertNotNull($intent->payload(), 'The payload stays for the retry.');
        self::assertSame(['failed' => 1], $this->queues(), 'The message sits in the failed transport and nowhere else.');
        self::assertCount(0, $server->accepted);

        // The manual retry restarts the intent and queues the delivery anew on `async`; the worker sends it from there.
        $id = (string) $this->connection()->fetchOne("SELECT id FROM messenger_messages WHERE queue_name = 'failed'");
        $retry = new CommandTester($application->find('messenger:failed:retry'));
        self::assertSame(0, $retry->execute(['id' => [$id], '--force' => true]));
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(0, $intent->attempts());
        self::assertNull($intent->failureReason());
        self::assertSame(['default' => 1], $this->queues(), 'The failure entry is gone, the delivery waits on async.');
        self::assertCount(0, $server->accepted);

        self::assertSame(0, $consume->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status());
        self::assertCount(1, $server->accepted, 'Exactly one message went out after the retry.');
        $headers = explode("\r\n\r\n", $server->accepted[0]->toString(), 2)[0];
        self::assertMatchesRegularExpression('/^To: canary-office@example\.invalid\r?$/m', $headers, 'The serialized message has only the intended recipient.');
        self::assertSame([], $this->queues(), 'Both queues are empty.');
    }

    public function testAMissingTokenFileFailsTheIntentWithItsOwnReasonAndLogsTheValidatorMessage(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container, 'canary-office@example.invalid');
        $builder = new MailMessageBuilder($container->get('twig'), $container->get(FieldSealer::class), '', '/nonexistent/tokens.email.json');
        $logger = new class() extends AbstractLogger {
            /** @var list<array{string, array<string, mixed>}> */
            public array $errors = [];

            public function log($level, \Stringable|string $message, array $context = []): void
            {
                if ('error' === $level) {
                    $this->errors[] = [(string) $message, $context];
                }
            }
        };
        $server = new RecordingTransport([RecordingTransport::ACCEPT]);

        MailWorker::handler($container, $server, builderOverride: $builder, loggerOverride: $logger)($message);

        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertSame('mail_tokens_invalid', $intent->failureReason());
        self::assertCount(1, $logger->errors);
        self::assertSame('mail_tokens_invalid', $logger->errors[0][1]['reason']);
        self::assertStringContainsString('/nonexistent/tokens.email.json" is missing or invalid', $logger->errors[0][1]['detail']);
        self::assertStringNotContainsString('canary-office', json_encode($logger->errors, \JSON_THROW_ON_ERROR), 'No address in the log.');
        self::assertCount(0, $server->accepted);
    }

    public function testRepeatedRejectionAfterAManualRetryKeepsTheFailureEntry(): void
    {
        $kernel = self::bootKernel();
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $bus = $container->get(MessageBusInterface::class);
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $bus->dispatch($message);
        $server = new RecordingTransport([...array_fill(0, 6, RecordingTransport::REJECT), RecordingTransport::ACCEPT]);
        $switch = $container->get(SwitchableTransportFactory::class);
        self::assertInstanceOf(SwitchableTransportFactory::class, $switch);
        $switch->use($server);
        $direct = MailWorker::handler($container, $server);
        $application = new Application($kernel);
        $application->setAutoExit(false);
        $consume = new CommandTester($application->find('messenger:consume'));
        $retry = new CommandTester($application->find('messenger:failed:retry'));
        $failedId = fn (): string => (string) $this->connection()->fetchOne("SELECT id FROM messenger_messages WHERE queue_name = 'failed'");

        // First delivery plan: two rejections through the handler (Messenger would wait between them), the third in the worker.
        $this->rejectTwice($direct, $message);
        self::assertSame(0, $consume->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        self::assertSame(['failed' => 1], $this->queues());

        // Manual retry, and the server keeps rejecting: the third rejection must end in the failure transport again.
        self::assertSame(0, $retry->execute(['id' => [$failedId()], '--force' => true]));
        self::assertSame(['default' => 1], $this->queues(), 'The restarted delivery runs on async.');
        $this->rejectTwice($direct, $message);
        self::assertSame(0, $consume->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertSame(3, $intent->attempts());
        self::assertSame(['failed' => 1], $this->queues(), 'Exactly one failure entry: the next manual retry stays possible.');
        self::assertCount(0, $server->accepted);

        // Second manual retry, the server accepts: delivered once, both queues empty.
        self::assertSame(0, $retry->execute(['id' => [$failedId()], '--force' => true]));
        self::assertSame(0, $consume->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
        self::assertCount(1, $server->accepted);
        self::assertSame([], $this->queues());
    }

    public function testOnlyTheFailureTransportRestartsAFailedIntent(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $server = new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::ACCEPT]);
        $send = MailWorker::handler($container, $server);

        foreach ([1, 2] as $attempt) {
            try {
                $send($message);
            } catch (RecoverableMessageHandlingException) {
                self::assertSame($attempt, MailWorker::intent($container, $message)->attempts());
            }
        }

        try {
            $send($message);
            self::fail('The third rejection is unrecoverable.');
        } catch (UnrecoverableMessageHandlingException) {
            self::assertSame(MailIntentStatus::Failed, MailWorker::intent($container, $message)->status());
        }

        // A redelivery on `async` (a crash between the third rejection and the failure-transport entry) sends nothing and
        // is unrecoverable, so Messenger writes the failure-transport entry now; also through the bus.
        foreach ([fn () => $send($message), fn () => MailWorker::retryFromFailed($container, $message, $server, fromFailureTransport: false)] as $redelivery) {
            try {
                $redelivery();
                self::fail('A redelivery for a failed intent is unrecoverable.');
            } catch (UnrecoverableMessageHandlingException|HandlerFailedException $exception) {
                self::assertInstanceOf(UnrecoverableMessageHandlingException::class, $exception instanceof HandlerFailedException ? $exception->getPrevious() : $exception);
            }
        }
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Failed, $intent->status());
        self::assertSame(3, $intent->attempts());
        self::assertCount(0, $server->accepted);
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'), 'Nothing released either.');

        // Back from the failure transport: the middleware restarts and queues the delivery on async; the handler then sends.
        MailWorker::retryFromFailed($container, $message, $server);
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame(0, $intent->attempts());
        self::assertSame(['default' => 1], $this->queues());
        self::assertCount(0, $server->accepted);
        $send($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
        self::assertCount(1, $server->accepted);
    }

    public function testACrashBeforeTheFailureTransportEntryIsRecoveredByTheRedelivery(): void
    {
        $kernel = self::bootKernel();
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $bus = $container->get(MessageBusInterface::class);
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $bus->dispatch($message);
        $server = new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::REJECT, RecordingTransport::ACCEPT]);
        $switch = $container->get(SwitchableTransportFactory::class);
        self::assertInstanceOf(SwitchableTransportFactory::class, $switch);
        $switch->use($server);
        $direct = MailWorker::handler($container, $server);

        // Three rejections are persisted, but the worker died before Messenger moved the message: it is still on `async`.
        foreach ([RecoverableMessageHandlingException::class, RecoverableMessageHandlingException::class, UnrecoverableMessageHandlingException::class] as $expected) {
            try {
                $direct($message);
            } catch (RecoverableMessageHandlingException|UnrecoverableMessageHandlingException $exception) {
                self::assertInstanceOf($expected, $exception);
            }
        }
        self::assertSame(MailIntentStatus::Failed, MailWorker::intent($container, $message)->status());
        self::assertSame(['default' => 1], $this->queues());

        $application = new Application($kernel);
        $application->setAutoExit(false);
        self::assertSame(0, new CommandTester($application->find('messenger:consume'))->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        self::assertSame(['failed' => 1], $this->queues(), 'The redelivery wrote the failure-transport entry without a send.');
        self::assertCount(0, $server->accepted);

        $id = (string) $this->connection()->fetchOne("SELECT id FROM messenger_messages WHERE queue_name = 'failed'");
        self::assertSame(0, new CommandTester($application->find('messenger:failed:retry'))->execute(['id' => [$id], '--force' => true]));
        self::assertSame(['default' => 1], $this->queues(), 'The manual retry requeues the delivery on async.');
        self::assertSame(0, new CommandTester($application->find('messenger:consume'))->execute(['receivers' => ['async'], '--limit' => '1', '--time-limit' => '20']));
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());
        self::assertCount(1, $server->accepted);
        self::assertSame([], $this->queues());
    }

    public function testAFailureAfterTheServerAcceptedTheMessageIsAnAcceptance(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        $smtp = new FakeSmtpServer();
        $smtp->start();

        try {
            // The real SMTP transport reconnects after every message (restart threshold 1); the fake server refuses the
            // reconnect with 554, an UnexpectedResponseException after DATA was answered with 250.
            $events = $container->get(EventDispatcherInterface::class);
            self::assertInstanceOf(EventDispatcherInterface::class, $events);
            $transport = new EsmtpTransport('127.0.0.1', $smtp->port, false, $events);
            $transport->setRestartThreshold(1);

            MailWorker::handler($container, $transport)($message);
        } finally {
            $smtp->stop();
        }
        $intent = MailWorker::intent($container, $message);
        self::assertSame(MailIntentStatus::Accepted, $intent->status(), 'The server took the message: the later failure is no rejection.');
        self::assertSame(0, $intent->attempts());
        self::assertSame(0, (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM messenger_messages'), 'No copy, no retry.');
    }

    public function testAnUnreachableServerIsADefiniteRejection(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $message = MailWorker::queue($container);
        // A port that was free a moment ago: the connection is refused before anything is sent.
        $socket = stream_socket_server('tcp://127.0.0.1:0');
        self::assertIsResource($socket);
        $name = stream_socket_get_name($socket, false);
        self::assertIsString($name);
        fclose($socket);
        $transport = new EsmtpTransport('127.0.0.1', (int) substr($name, (int) strrpos($name, ':') + 1));

        // Through the bus with the container's handler and transport factory, as the worker runs it.
        try {
            MailWorker::retryFromFailed($container, $message, $transport, fromFailureTransport: false);
            self::fail('A refused connection is a rejected attempt.');
        } catch (HandlerFailedException $failed) {
            self::assertInstanceOf(RecoverableMessageHandlingException::class, $failed->getPrevious());
            $intent = MailWorker::intent($container, $message);
            self::assertSame(MailIntentStatus::Queued, $intent->status());
            self::assertSame(1, $intent->attempts());
            self::assertSame('transport_error', $intent->failureReason());
        }
    }

    private function rejectTwice(callable $send, SendMailIntent $message): void
    {
        foreach ([1, 2] as $attempt) {
            try {
                $send($message);
                self::fail('A rejected send asks Messenger for a retry.');
            } catch (RecoverableMessageHandlingException) {
                self::assertSame($attempt, MailWorker::intent(self::getContainer(), $message)->attempts());
            }
        }
    }

    /** @return array<string, int> messages per queue */
    private function queues(): array
    {
        $rows = $this->connection()->fetchAllAssociative('SELECT queue_name, COUNT(*) AS n FROM messenger_messages GROUP BY queue_name');

        return array_combine(array_map(static fn (array $row): string => (string) $row['queue_name'], $rows), array_map(static fn (array $row): int => (int) $row['n'], $rows));
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }
}
