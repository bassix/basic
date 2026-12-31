<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Tests\Support\StarterModules;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Finder\Finder;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use Symfony\Component\Scheduler\Attribute\AsCronTask;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

#[Group('critical')]
final class ModuleJobsTest extends TestCase
{
    public function testStarterScheduleMatchesThePreMigrationSchedule(): void
    {
        $schedule = [];

        foreach (StarterModules::configured() as $id => $module) {
            if (str_starts_with($id, 'project_')) {
                continue;
            }

            foreach (['module' => $module['scheduler_tasks'], 'retention' => $module['retention_tasks'] ?? []] as $kind => $tasks) {
                foreach ($tasks as $class) {
                    $task = new \ReflectionClass($class);
                    $attributes = $task->getAttributes(AsPeriodicTask::class);
                    self::assertCount(1, $attributes, $class);
                    $period = $attributes[0]->newInstance();
                    self::assertSame('default', $period->schedule);
                    $schedule[$task->getShortName()] = [$period->frequency, $kind];
                }
            }
        }
        ksort($schedule);
        self::assertSame([
            'AssignmentNotices'             => ['1 day', 'retention'],
            'CommentNotices'                => ['1 day', 'retention'],
            'CompactUsageTask'              => ['1 day', 'module'],
            'ExpireRegistrationsTask'       => ['1 day', 'retention'],
            'FailedMailErrors'              => ['1 day', 'module'],
            'ForgetBlockedAddresses'        => ['1 day', 'module'],
            'ImportContactRepliesTask'      => ['1 minute', 'module'],
            'PlanCampaignSendingTask'       => ['1 minute', 'module'],
            'PromoteScheduledLanguages'     => ['1 minute', 'module'],
            'PromoteScheduledPages'         => ['1 minute', 'module'],
            'PurgeContactAttachments'       => ['1 hour', 'retention'],
            'PurgeUsageTask'                => ['1 day', 'retention'],
            'ReadBounceReportsTask'         => ['1 minute', 'module'],
            'RetainMailRecords'             => ['1 day', 'module'],
            'ScheduledMailContentErasures'  => ['1 minute', 'module'],
            'SendWaitingConfirmationsTask'  => ['1 minute', 'module'],
            'TrashPendingRegistrationsTask' => ['1 day', 'module'],
            'TrashPendingSubscribersTask'   => ['1 day', 'retention'],
            'TrashSpamComments'             => ['1 hour', 'retention'],
            'TrashSpamContactRequests'      => ['1 day', 'retention'],
        ], $schedule);
    }

    public function testEveryScheduledServiceAndHandledMessageHasOneOwner(): void
    {
        $owners = [];

        foreach (StarterModules::configured() as $id => $module) {
            foreach (['scheduler_tasks', 'retention_tasks', 'messages'] as $key) {
                foreach ($module[$key] ?? [] as $class) {
                    self::assertArrayNotHasKey($class, $owners, $class);
                    $owners[$class] = $id;
                }
            }
        }
        $missing = [];

        foreach (new Finder()->files()->in(__DIR__ . '/../../src')->name('*.php')->contains('/AsPeriodicTask|AsCronTask|AsMessageHandler/') as $file) {
            $name = 'App\\' . str_replace('/', '\\', substr($file->getRelativePathname(), 0, -4));
            self::assertTrue(class_exists($name), $name);
            $class = new \ReflectionClass($name);

            foreach ([$class, ...$class->getMethods()] as $target) {
                $scheduled = [] !== $target->getAttributes(AsPeriodicTask::class) || [] !== $target->getAttributes(AsCronTask::class);

                if ($scheduled && !isset($owners[$name])) {
                    $missing[] = $name;
                }

                foreach ($target->getAttributes(AsMessageHandler::class) as $attribute) {
                    $handler = $attribute->newInstance();
                    $method = $target instanceof \ReflectionMethod ? $target : $class->getMethod($handler->method ?? '__invoke');
                    $message = $handler->handles ?? (string) $method->getParameters()[0]->getType();

                    if (!isset($owners[$message])) {
                        $missing[] = $name . ' handles ' . $message;
                    }
                }
            }
        }
        self::assertSame([], $missing);
    }
}
