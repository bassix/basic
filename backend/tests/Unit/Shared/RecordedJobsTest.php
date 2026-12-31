<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Scheduler\RecordedJobs;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Cache\CacheItemPoolInterface;
use Psr\Log\AbstractLogger;
use Symfony\Component\Messenger\Event\WorkerStartedEvent;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Transport\Receiver\ReceiverInterface;
use Symfony\Component\Messenger\Worker;
use Symfony\Component\Scheduler\Event\FailureEvent;
use Symfony\Component\Scheduler\Event\PostRunEvent;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\RecurringMessage;
use Symfony\Component\Scheduler\Schedule;
use Symfony\Component\Scheduler\ScheduleProviderInterface;
use Symfony\Component\Scheduler\Trigger\PeriodicalTrigger;

#[Group('critical')]
final class RecordedJobsTest extends TestCase
{
    /** #3055: the status is worth less than the job. A pool that is away stops neither the publication nor the mail, and its message stays out of the log. */
    public function testAPoolThatIsAwayStopsNoJobAndItsMessageStaysOutOfTheLog(): void
    {
        $pool = self::createStub(CacheItemPoolInterface::class);
        $pool->method('getItem')->willThrowException(new \RuntimeException('canary: no space left on /srv/private'));
        $logger = new class() extends AbstractLogger {
            /** @var list<string> */
            public array $lines = [];

            public function log($level, string|\Stringable $message, array $context = []): void
            {
                $this->lines[] = $message . json_encode($context, \JSON_THROW_ON_ERROR);
            }
        };
        $schedule = self::createStub(ScheduleProviderInterface::class);
        $schedule->method('getSchedule')->willReturn(new Schedule()->add(RecurringMessage::every('1 minute', new \stdClass())));
        $jobs = new RecordedJobs($schedule, $pool, new FixedClock(), $logger);
        $context = new MessageContext('default', 'id', new PeriodicalTrigger(60), new \DateTimeImmutable('2031-03-04T10:00:00Z'));

        $jobs->ran(new PostRunEvent($schedule, $context, new \stdClass()));
        $jobs->started(new WorkerStartedEvent(new Worker(['scheduler_default' => self::createStub(ReceiverInterface::class)], self::createStub(MessageBusInterface::class))));
        $jobs->failed(new FailureEvent($schedule, $context, new \stdClass(), new \RuntimeException('canary')));

        self::assertCount(3, $logger->lines);
        self::assertStringContainsString('RuntimeException', $logger->lines[0]);
        self::assertStringNotContainsString('canary', implode('', $logger->lines));
    }
}
