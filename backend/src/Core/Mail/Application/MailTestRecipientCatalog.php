<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface MailTestRecipientCatalog
{
    /** @return list<string> */
    public function recipients(): array;
}
