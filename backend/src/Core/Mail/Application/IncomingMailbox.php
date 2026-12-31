<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\InboundScan;

/** Private Mail-side IMAP reader. Fetches bounded inline text per message; never mutates flags or downloads attachment contents. */
interface IncomingMailbox
{
    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(MailAccount $account, string $folder, ?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): InboundBatch;
}
