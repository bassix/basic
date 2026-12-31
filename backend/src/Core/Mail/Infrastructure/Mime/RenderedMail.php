<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Mime;

use Symfony\Component\Mailer\Envelope;
use Symfony\Component\Mime\Email;

/** A mail ready for the transport: the message and the SMTP envelope with the bounce address as sender (R-95-50). */
final readonly class RenderedMail
{
    public function __construct(public Email $email, public Envelope $envelope)
    {
    }
}
