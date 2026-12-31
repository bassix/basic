<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Tests\Support\ProbeKernel;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * R-95-51 and R-95-62 on the selected engine: the intent and its queue row are written in the caller's transaction. A
 * rollback leaves neither, a commit leaves exactly one of each, a repeated dispatch adds nothing, and no field of the
 * request reaches a log record (R-95-70).
 */
#[Group('critical')]
final class MailDispatcherTest extends KernelTestCase
{
    public function testARollbackLeavesNeitherIntentNorQueueRow(): void
    {
        $em = $this->em();
        $dispatcher = $this->dispatcher();

        try {
            $em->wrapInTransaction(function () use ($dispatcher): never {
                $dispatcher->dispatch($this->request());
                self::assertSame(1, $this->rows('mail_intent'), 'Inside the transaction the intent is visible to the connection.');

                throw new \RuntimeException('The record could not be stored.');
            });
        } catch (\RuntimeException $exception) {
            self::assertSame('The record could not be stored.', $exception->getMessage());
        }

        self::assertSame(0, $this->rows('mail_intent'));
        self::assertSame(0, $this->rows('messenger_messages'));
    }

    public function testACommitLeavesOneIntentAndOneQueueRowAndARepeatedDispatchAddsNothing(): void
    {
        $em = $this->em();
        $dispatcher = $this->dispatcher();
        $backlog = $this->probe(ProbeKernel::ALIAS_QUEUE_BACKLOG);
        self::assertInstanceOf(QueueBacklog::class, $backlog);
        self::assertSame(0, $backlog->queued());

        $id = $em->wrapInTransaction(fn (): string => $dispatcher->dispatch($this->request()));

        self::assertSame(1, $this->rows('mail_intent'));
        self::assertSame(1, $this->rows('messenger_messages'));
        self::assertSame(1, $backlog->queued());
        $queue = $this->connection()->fetchAssociative('SELECT queue_name, body FROM messenger_messages');
        self::assertIsArray($queue);
        self::assertSame('default', $queue['queue_name']);
        self::assertStringContainsString($id, (string) $queue['body']);

        $intent = $em->find(MailIntent::class, $id);
        self::assertInstanceOf(MailIntent::class, $intent);
        self::assertSame(MailIntentStatus::Queued, $intent->status());
        self::assertSame('office@example.com', $intent->address);
        $payload = $intent->payload();
        self::assertIsArray($payload);
        self::assertSame(['message' => 'Hello from the test.'], $payload['request']['fields']);
        self::assertSame('en', $payload['request']['locale'], 'Polish is not among the snapshot locales, the default applies.');
        self::assertSame('noreply@example.com', $payload['sender']['from'], 'The sender roles are snapshotted at creation (R-95-50).');
        self::assertSame($payload['sender']['from'], $payload['sender']['bounce']);

        self::assertSame($id, $dispatcher->dispatch($this->request()), 'The same request names the same intent.');
        self::assertSame(1, $this->rows('mail_intent'));
        self::assertSame(1, $this->rows('messenger_messages'));
    }

    public function testNoFieldOfTheRequestReachesTheLog(): void
    {
        $canary = 'canary-message-' . bin2hex(random_bytes(6));
        $address = 'canary-' . bin2hex(random_bytes(4)) . '@example.invalid';
        $this->dispatcher()->dispatch($this->request($address, $canary));

        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $captured = '';
        $queued = false;

        foreach ($handler->getRecords() as $record) {
            $captured .= $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR);
            $queued = $queued || 'Mail intent queued.' === $record->message;
        }

        self::assertTrue($queued, 'The dispatcher logs the result with occasion, role and intent ID.');
        self::assertStringNotContainsString($canary, $captured);
        self::assertStringNotContainsString($address, $captured);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }

    private function request(string $address = 'office@example.com', string $message = 'Hello from the test.'): NotificationRequest
    {
        $branding = new BrandingSnapshot('Example Site', 'en', ['en', 'de'], '#112233', '#445566', null, 'https://example.com/assets/brand/logo.svg');

        return new NotificationRequest('contact-operator', '019a0000-0000-7000-8000-000000000001', 'operator', $address, 'pl', $branding, ['message' => $message]);
    }

    private function rows(string $table): int
    {
        return (int) $this->connection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
    }

    private function connection(): Connection
    {
        $connection = self::getContainer()->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);

        return $connection;
    }

    private function em(): EntityManagerInterface
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);

        return $em;
    }

    private function dispatcher(): MailDispatcher
    {
        $dispatcher = $this->probe(ProbeKernel::ALIAS_MAIL_DISPATCHER);
        self::assertInstanceOf(MailDispatcher::class, $dispatcher);

        return $dispatcher;
    }

    /** Test-only aliases of the probe kernel: the ports have no consumer yet, the real container would drop them. */
    private function probe(string $alias): object
    {
        return self::getContainer()->get($alias);
    }
}
