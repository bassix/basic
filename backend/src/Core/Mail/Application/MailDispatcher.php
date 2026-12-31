<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\NotificationRequest;

/**
 * The only way other contexts ask for a mail (R-95-51): called inside the transaction of the record, it stores one
 * MailIntent per request and queues delivery on the same connection. Unroutable operator notices are stored as failed without a job.
 * Returns the intent ID; a request that names an already queued intent returns the existing ID and writes nothing.
 */
interface MailDispatcher
{
    public function dispatch(NotificationRequest $request): string;

    /** Cancel only unclaimed intents in the caller's transaction, retaining their conversation and payload.
     * @param list<string> $recordIds
     */
    public function cancelQueued(string $occasion, array $recordIds, string $reason): void;

    /** Whether `dispatch()` would need another queue slot; false when one for the same request is already there. */
    public function isNew(NotificationRequest $request): bool;
}
