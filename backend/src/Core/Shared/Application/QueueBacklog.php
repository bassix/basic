<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Mail jobs waiting for the worker; the send budget (R-95-18) and /api/health read it, the Mail context implements it. */
interface QueueBacklog
{
    /** The lock every producer of mails takes around its queue-budget check and its dispatch, so the budget holds across processes. */
    public const string ADMISSION_LOCK = 'mail-admission';

    /** Seconds after which an abandoned admission lock (a crashed process) expires. */
    public const int ADMISSION_LOCK_TTL = 30;

    /** Queued sends eligible for admission accounting; excludes newsletter jobs held by an off module. */
    public function queued(): int;
}
