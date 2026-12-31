<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Transport;

use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailRouting;

final readonly class OperatorMailTestRecipients implements MailTestRecipientCatalog, MailInternalRecipients
{
    public function __construct(private MailRoutingReader $routing)
    {
    }

    public function recipients(): array
    {
        $routing = ($this->routing)();

        if (!$routing instanceof OperatorMailRouting) {
            return [];
        }

        $recipients = array_values(array_unique([...$routing->contactRecipients, ...$routing->systemRecipients, ...$routing->moderationRecipients]));

        return array_values(array_filter($recipients, \App\Core\Shared\Application\MailConfiguration::isAddress(...)));
    }
}
