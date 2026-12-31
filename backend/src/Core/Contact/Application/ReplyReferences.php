<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Mail\Application\AcceptedMailReference;

interface ReplyReferences
{
    public function byMessageId(string $messageId): ?AcceptedMailReference;
}
