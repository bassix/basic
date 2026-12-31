<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;

/**
 * Exact-byte Sent copy transport. An uncertain lookup must never be reported as absent. `MailServerNotReached` says that the
 * server was not reached; its `$filed` tells whether the copy had arrived there before.
 */
interface SentMailbox
{
    public function search(MailAccount $account, string $folder, string $messageId): SentMailboxResult;

    public function append(MailAccount $account, string $folder, string $bytes, \DateTimeImmutable $date): SentMailboxResult;

    public function verify(MailAccount $account): SentMailboxFolders;
}
