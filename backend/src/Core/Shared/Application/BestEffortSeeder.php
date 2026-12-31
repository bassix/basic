<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Optional environment conveniences must not prevent required starter data from being seeded. */
interface BestEffortSeeder extends Seeder
{
}
