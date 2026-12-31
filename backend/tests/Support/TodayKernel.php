<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** The probe kernel without the customer area (today's customer accounts), whatever `TEST_CUSTOMER_MODEL` says. */
final class TodayKernel extends ProbeKernel
{
    #[\Override]
    protected function personModel(): bool
    {
        return false;
    }
}
