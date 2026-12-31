<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailIntent;

interface AccountAwareMailTransportFactory extends MailTransportFactory
{
    public function transportFor(MailIntent $intent): \Symfony\Component\Mailer\Transport\TransportInterface;
}
