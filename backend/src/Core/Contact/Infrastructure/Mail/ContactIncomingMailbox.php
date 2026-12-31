<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Mail;

use App\Core\Contact\Application\IncomingReplies;
use App\Core\Mail\Application\InboundBatch;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Mail\Application\VerifiedInbox;
use App\Core\Shared\Application\InboundScan;

final readonly class ContactIncomingMailbox implements IncomingReplies
{
    public function __construct(private VerifiedInbox $mail)
    {
    }

    public function sourceKey(): ?string
    {
        return $this->mail->sourceKey();
    }

    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): ?InboundBatch
    {
        return $this->mail->read($cursorUidValidity, $afterUid, $limit, $scan);
    }

    public function serverFault(): ?string
    {
        return $this->mail->serverFault();
    }

    public function isSilence(\Throwable $failure): bool
    {
        return $this->mail->isSilence($failure);
    }
}
