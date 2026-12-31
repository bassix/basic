<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Mail\Application\InboundBatch;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Shared\Application\InboundScan;

interface IncomingReplies
{
    public function sourceKey(): ?string;

    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): ?InboundBatch;

    /** Why no replies arrive at the moment, as a safe code; null while nothing is known to be wrong. */
    public function serverFault(): ?string;

    /** Whether this failure of `read()` says only that the mail server did not answer: nothing was read, and a later try goes on. */
    public function isSilence(\Throwable $failure): bool;
}
