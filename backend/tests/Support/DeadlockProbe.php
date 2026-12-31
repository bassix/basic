<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * A message for HiddenDeadlockTest (#3082). The task `end` makes its handler lose the transaction the way MariaDB
 * takes it from the victim of a deadlock; every other task is the id of the row that the handler writes.
 */
final readonly class DeadlockProbe
{
    public const string END = 'end';

    public function __construct(public string $task)
    {
    }
}
