<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Asked by the mail worker before it claims an intent: the context that requested a mail may ask the worker to wait
 * (a paused campaign) without cancelling anything, so the mail goes out unchanged once the wait is over. A guard
 * (NotificationGuard) ends a mail for good; a deferral never does. Services implementing it are tagged `app.notification_deferral`.
 */
interface NotificationDeferral
{
    /** @return int|null null when the mail may be claimed now, otherwise the seconds after which the worker asks again */
    public function wait(string $occasion, string $recordId): ?int;
}
