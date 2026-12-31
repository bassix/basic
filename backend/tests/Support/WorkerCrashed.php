<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Simulates a process that dies inside the handler: not a transport rejection, so the claim stays in place. */
final class WorkerCrashed extends \RuntimeException
{
}
