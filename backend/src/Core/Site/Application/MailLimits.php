<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

final readonly class MailLimits
{
    public function __construct(public int $queueMax, public int $mailsPerHour)
    {
    }
}
