<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Scheduler\RetainMailRecords;
use App\Core\Mail\Infrastructure\Scheduler\ScheduledMailContentErasures;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\Scheduler\ScheduleProvider;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;

/** The daily task clears content at 90 days and deletes metadata at 365 days, regardless of send status. */
#[Group('critical')]
final class RetainMailRecordsTest extends KernelTestCase
{
    public function testContentIsClearedAtNinetyDaysAndMetadataAtOneYear(): void
    {
        $container = self::getContainer();
        $intents = $container->get(MailIntents::class);
        self::assertInstanceOf(MailIntents::class, $intents);
        $now = $container->get(Clock::class)->now();

        $intents->add($this->failed('a@example.com', $now->modify('-89 days')));
        $oldFailed = $this->failed('b@example.com', $now->modify('-91 days'));
        $intents->add($oldFailed);
        $intents->add($this->failed('e@example.com', $now->modify('-366 days')));
        $accepted = MailIntent::queue('contact-operator', 'rec-1', 'operator', 'c@example.com', ['request' => []], $now->modify('-91 days'));
        $accepted->claim('worker', $now->modify('-91 days'), 600);
        $accepted->accept($now->modify('-91 days'));
        $intents->add($accepted);
        $intents->add(MailIntent::queue('contact-operator', 'rec-1', 'operator', 'd@example.com', ['request' => []], $now->modify('-91 days')));

        $task = $container->get(RetainMailRecords::class);
        self::assertInstanceOf(RetainMailRecords::class, $task);
        self::assertGreaterThanOrEqual(4, $task());

        $connection = $container->get('doctrine.dbal.default_connection');
        self::assertInstanceOf(Connection::class, $connection);
        $rows = $connection->fetchAllAssociative('SELECT address, status, payload, content_pruned_at FROM mail_intent ORDER BY address');
        self::assertCount(4, $rows);
        self::assertSame(['a@example.com', 'b@example.com', 'c@example.com', 'd@example.com'], array_column($rows, 'address'));
        self::assertNotNull($rows[0]['payload'], 'Content younger than 90 days remains available for a failed intent.');
        self::assertNull($rows[0]['content_pruned_at']);

        foreach (array_slice($rows, 1) as $row) {
            self::assertNull($row['payload'], 'Old content is removed regardless of send status.');
            self::assertNotNull($row['content_pruned_at']);
        }
        self::assertSame(['failed', 'failed', 'accepted', 'cancelled'], array_column($rows, 'status'));
        self::assertNotNull($intents->get($oldFailed->id)?->contentPrunedAt(), 'The mapped retention timestamp is hydrated for an old intent.');
    }

    public function testTheTaskIsPartOfTheDefaultSchedule(): void
    {
        $schedule = self::getContainer()->get(ScheduleProvider::class)->getSchedule();
        $tasks = [];

        foreach ($schedule->getRecurringMessages() as $recurring) {
            $context = new MessageContext('default', $recurring->getId(), $recurring->getTrigger(), new \DateTimeImmutable());

            foreach ($recurring->getMessages($context) as $message) {
                if ($message instanceof ServiceCallMessage) {
                    $tasks[] = $message->getServiceId();
                }
            }
        }

        self::assertContains(RetainMailRecords::class, $tasks);
        self::assertContains(ScheduledMailContentErasures::class, $tasks, 'Committed erasure jobs are recovered by the worker schedule.');
    }

    private function failed(string $address, \DateTimeImmutable $createdAt): MailIntent
    {
        $intent = MailIntent::queue('contact-operator', 'rec-1', 'operator', $address, ['request' => []], $createdAt);

        for ($attempt = 1; $attempt <= MailIntent::MAX_ATTEMPTS; ++$attempt) {
            $intent->claim('worker', $createdAt, 600);
            $intent->reject('550 rejected');
        }

        return $intent;
    }
}
