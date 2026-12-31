<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Service;

use App\Core\Shared\Application\Service\ServiceReason;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** The closed list of reason codes of the service contract and the state each one implies (#2121). */
#[Group('critical')]
final class ServiceReasonTest extends TestCase
{
    public function testEveryCodeImpliesTheStateOfTheContract(): void
    {
        $byState = [];

        foreach (ServiceReason::cases() as $reason) {
            $byState[$reason->state()->value][] = $reason->value;
        }

        self::assertSame([
            'ok'      => ['queued'],
            'standby' => ['unloaded', 'loading', 'busy', 'memory', 'maintenance', 'other'],
            'down'    => ['model_missing', 'timeout', 'refused', 'dns', 'tls', 'status', 'auth', 'invalid'],
        ], $byState);
    }

    public function testACodeOutsideTheListBecomesOther(): void
    {
        self::assertSame(ServiceReason::Busy, ServiceReason::fromCode('busy'));
        self::assertSame(ServiceReason::Other, ServiceReason::fromCode('gpu_on_fire'));
        self::assertSame(ServiceReason::Other, ServiceReason::fromCode(''));
    }
}
