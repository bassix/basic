<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** The operator's routing recipients, used to keep their addresses private. */
interface MailInternalRecipients
{
    /** @return list<string> */
    public function recipients(): array;
}
