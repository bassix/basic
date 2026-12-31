<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailTestRecipientCatalog;

/** Both ports alias the same operator service in the container. */
final readonly class FixedMailRecipients implements MailInternalRecipients, MailTestRecipientCatalog
{
    /** @param list<string> $addresses */
    public function __construct(private array $addresses)
    {
    }

    public function recipients(): array
    {
        return $this->addresses;
    }
}
