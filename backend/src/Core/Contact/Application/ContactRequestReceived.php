<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/**
 * Domain event of the Contact context (R-31-03): dispatched synchronously on `event.bus` inside the transaction that
 * stores a `new` request, never for `spam`. It carries the ID only; a handler loads what it needs (the mail package).
 */
final readonly class ContactRequestReceived
{
    public function __construct(public string $requestId)
    {
    }
}
