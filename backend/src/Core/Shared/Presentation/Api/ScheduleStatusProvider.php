<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\ReadSchedule;
use App\Core\Shared\Presentation\Api\Resource\ScheduleStatus;

/** @implements ProviderInterface<ScheduleStatus> */
final readonly class ScheduleStatusProvider implements ProviderInterface
{
    public function __construct(private ReadSchedule $schedule)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ScheduleStatus
    {
        return new ScheduleStatus(...$this->schedule->status());
    }
}
