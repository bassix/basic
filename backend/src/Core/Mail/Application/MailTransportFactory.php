<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use Symfony\Component\Mailer\Transport\TransportInterface;

/**
 * Hands the worker the transport it sends through (92: the active, verified MailAccount from step 33, until then
 * MAILER_DSN). The concrete transport, not the Mailer's Transports wrapper: the worker opens the SMTP connection
 * itself before the send, so a refused connection is a definite rejection and only a failure after the message was on
 * the wire counts as uncertain (R-95-51).
 */
interface MailTransportFactory
{
    public function transport(): TransportInterface;
}
