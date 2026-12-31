<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Mail;

use App\Core\Contact\Application\PlanContactMails;
use App\Core\Contact\Application\ReplyReferences;
use App\Core\Contact\Application\SendContactReply;
use App\Core\Mail\Application\AcceptedMailReference;
use App\Core\Mail\Application\AcceptedMailReferenceLookup;

final readonly class MailContactReference implements ReplyReferences
{
    public function __construct(private AcceptedMailReferenceLookup $mail)
    {
    }

    public function byMessageId(string $messageId): ?AcceptedMailReference
    {
        return $this->mail->byMessageId($messageId, [PlanContactMails::OPERATOR, PlanContactMails::CONFIRMATION, SendContactReply::OCCASION]);
    }
}
