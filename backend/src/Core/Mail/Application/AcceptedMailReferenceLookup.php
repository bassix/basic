<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface AcceptedMailReferenceLookup
{
    /** @param non-empty-list<string> $kinds */
    public function byMessageId(string $messageId, array $kinds): ?AcceptedMailReference;
}
