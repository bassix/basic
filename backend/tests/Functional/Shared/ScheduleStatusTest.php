<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Infrastructure\Scheduler\PromoteScheduledLanguages;
use App\Core\Content\Infrastructure\Scheduler\PromoteScheduledPages;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\MutableClock;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Psr\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\Cache\Adapter\FilesystemAdapter;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Event\WorkerMessageFailedEvent;
use Symfony\Component\Messenger\Event\WorkerMessageHandledEvent;
use Symfony\Component\Messenger\Event\WorkerStartedEvent;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Messenger\Transport\Receiver\ReceiverInterface;
use Symfony\Component\Messenger\Worker;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\Messenger\ScheduledStamp;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;
use Symfony\Component\Scheduler\Trigger\PeriodicalTrigger;

/** #3055: when the service for the timed jobs does not run, the system status says so. */
#[Group('critical')]
final class ScheduleStatusTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private MutableClock $clock;

    private string $pool;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        $this->pool = sys_get_temp_dir() . '/schedule-status-' . bin2hex(random_bytes(6));
        self::getContainer()->set('app.cache.scheduler', new FilesystemAdapter('scheduler', 0, $this->pool));
        self::getContainer()->set(Clock::class, $this->clock = new MutableClock());
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->pool);
        parent::tearDown();
    }

    /** Codex, round 1 of #3055: a job that never came hid behind another one of the same rhythm. */
    public function testEveryJobAnswersForItselfFromTheStartOfTheServiceToAFailure(): void
    {
        self::signInAs($this->client, self::staff('schedule@example.org'));
        $never = $this->read();
        self::assertSame([false, null, ['waiting']], [$never['running'], $never['lastRun'], array_values(array_unique(array_column($never['jobs'], 'state')))]);
        self::assertSame([60, 86400], [$never['jobs'][0]['every'], end($never['jobs'])['every']]);
        self::assertContains('PromoteScheduledPages', array_column($never['jobs'], 'name'));

        // The service starts, and all but one job of every minute come.
        $this->start('async');
        $this->start('async', 'scheduler_default');
        $this->finish(PromoteScheduledLanguages::class);
        $first = $this->clock->now()->format(\DATE_ATOM);
        self::assertSame([true, $first, 'ok', $first], [$this->read()['running'], $this->read()['lastRun'], ...$this->job('PromoteScheduledLanguages')]);
        self::assertSame(['waiting', null], $this->job('PromoteScheduledPages'), 'It has a few minutes, as after every start.');
        $this->clock->advance(420);
        $this->start('async', 'scheduler_default');
        $this->finish(PromoteScheduledLanguages::class);
        self::assertTrue($this->read()['running']);
        self::assertSame('ok', $this->job('PromoteScheduledLanguages')[0]);
        self::assertSame(['never', null], $this->job('PromoteScheduledPages'));
        self::assertSame(['waiting', null], $this->job('RetainMailRecords'), 'A daily job has its day.');

        // It comes once and then no more, while the other one goes on. Five minutes are a restart, more are not.
        $this->finish(PromoteScheduledPages::class);
        $came = $this->clock->now()->format(\DATE_ATOM);
        self::assertSame('ok', $this->job('PromoteScheduledPages')[0]);
        $this->clock->advance(300);
        self::assertSame(['ok', $came], $this->job('PromoteScheduledPages'));
        $this->clock->advance(120);
        self::assertFalse($this->read()['running'], 'Nothing came at all.');
        $this->finish(PromoteScheduledLanguages::class);
        self::assertTrue($this->read()['running']);
        self::assertSame(['late', $came], $this->job('PromoteScheduledPages'));

        $this->finish(PromoteScheduledPages::class, new \RuntimeException('canary-reason'));
        self::assertSame('failed', $this->job('PromoteScheduledPages')[0]);
        self::assertStringNotContainsString('canary', json_encode($this->read(), \JSON_THROW_ON_ERROR));
        $this->finish(PromoteScheduledPages::class);
        self::assertSame('ok', $this->job('PromoteScheduledPages')[0]);
        $this->clock->advance(3 * 86400);
        self::signInAs($this->client, self::staff('later@example.org'));
        self::assertSame(['never', null], $this->job('RetainMailRecords'));
    }

    public function testOnlyTheAdministrationReadsItAndThePublicHealthSaysNothingOfIt(): void
    {
        self::assertSame(401, $this->client->request('GET', '/api/admin/schedule')->getStatusCode());
        self::assertSame(['status', 'version', 'commit', 'database', 'queue'], array_keys(array_filter($this->client->request('GET', '/api/health')->toArray(false), static fn (mixed $value): bool => null !== $value)));
        self::signInAs($this->client, self::staff('editor@example.org', profiles: [Profile::Editorial]));
        self::assertSame(403, $this->client->request('GET', '/api/admin/schedule')->getStatusCode());
    }

    /** The worker begins to take messages from these transports. */
    private function start(string ...$transports): void
    {
        $receivers = array_fill_keys($transports, self::createStub(ReceiverInterface::class));
        self::getContainer()->get(EventDispatcherInterface::class)->dispatch(new WorkerStartedEvent(new Worker($receivers, self::createStub(MessageBusInterface::class))));
    }

    /** @return array{string, ?string} state and last run */
    private function job(string $name): array
    {
        $job = array_column($this->read()['jobs'], null, 'name')[$name];

        return [$job['state'], $job['lastRun']];
    }

    /** @return array<string, mixed> `running`, `lastRun` and the `jobs` with `name`, `every`, `lastRun` and `state` */
    private function read(): array
    {
        $response = $this->client->request('GET', '/api/admin/schedule');
        self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);

        return $response->toArray();
    }

    /** As the worker does: the event of Messenger after a message of the schedule.
     * @param class-string $job */
    private function finish(string $job, ?\Throwable $failure = null): void
    {
        $envelope = new Envelope(new ServiceCallMessage($job), [new ScheduledStamp(new MessageContext('default', $job, new PeriodicalTrigger(60), $this->clock->now()))]);
        self::getContainer()->get(EventDispatcherInterface::class)->dispatch($failure instanceof \Throwable
            ? new WorkerMessageFailedEvent($envelope, 'scheduler_default', $failure)
            : new WorkerMessageHandledEvent($envelope, 'scheduler_default'));
    }
}
