<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

final readonly class ContactRules
{
    public function __construct(public bool $confirmation, public bool $notifyOperator, public int $retentionDays, public int $queueMax)
    {
    }
}
