<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\NotificationRequest;

/** Rebuilds only a current, permitted business source. No old queued payload or EML is replayed. */
interface MailResendSource
{
    public function sourceVersion(MailResendReference $original): ?int;

    public function requestFor(MailResendReference $original, int $expectedSourceVersion): ?NotificationRequest;
}
