<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Queue message on the transport `async`: the worker claims and sends the named intent (R-95-51). */
final readonly class SendMailIntent
{
    public function __construct(public string $intentId)
    {
    }
}
