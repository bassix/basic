<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Infrastructure\Scheduler\ScheduleProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Lock\LockInterface;
use Symfony\Contracts\Cache\CacheInterface;

/** The default schedule is stateful (checkpoints below var/share) and locked, so two workers never run a task twice. */
#[Group('critical')]
final class SchedulerProviderTest extends KernelTestCase
{
    public function testTheDefaultScheduleIsStatefulAndLocked(): void
    {
        $kernel = self::bootKernel();
        $schedule = self::getContainer()->get(ScheduleProvider::class)->getSchedule();
        self::assertInstanceOf(CacheInterface::class, $schedule->getState());
        self::assertInstanceOf(LockInterface::class, $schedule->getLock());
        self::assertTrue($schedule->shouldProcessOnlyLastMissedRun());

        $tester = new CommandTester(new Application($kernel)->find('debug:scheduler'));
        self::assertSame(0, $tester->execute(['schedule' => ['default']]));
        self::assertStringContainsString('default', $tester->getDisplay());
    }
}
