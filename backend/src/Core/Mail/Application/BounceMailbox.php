<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;

/** Private Mail-side IMAP reader of the bounce mailbox: raw messages only, never mutating flags, never deleting. */
interface BounceMailbox
{
    /** @param int|null $cursorUidValidity null on the first read; a different value restarts at UID 1 */
    public function read(MailAccount $account, ?int $cursorUidValidity, int $afterUid, int $limit): BounceBatch;
}
