<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/**
 * Asked by the mail worker right before it sends (R-32-31 step 4): the context that requested a mail says whether its
 * record still wants it, for example an invitation that was revoked or expired while the mail waited in the queue.
 * Services implementing it are tagged `app.notification_guard`; a guard answers null for occasions it does not own.
 */
interface NotificationGuard
{
    /** @return ?string null when the mail may go out, otherwise a short reason code; the intent is then cancelled unsent */
    public function refusal(string $occasion, string $recordId): ?string;
}
