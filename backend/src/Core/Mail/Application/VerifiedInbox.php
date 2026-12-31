<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\InboundScan;

/** Published mailbox reader; null means no verified incoming account is configured. */
interface VerifiedInbox
{
    public function sourceKey(): ?string;

    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): ?InboundBatch;

    /** Why no mail arrives at the moment, as a safe code (`mail_server_silent`); null while nothing is known to be wrong. */
    public function serverFault(): ?string;

    /** Whether this failure of `read()` says only that the mail server did not answer: nothing was read, and a later try goes on. */
    public function isSilence(\Throwable $failure): bool;
}
