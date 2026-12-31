<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** The answer to an upload: the opaque token the contact submission names, and what the visitor may show back. */
final readonly class ReceivedAttachment
{
    public function __construct(public string $token, public string $name, public int $bytes)
    {
    }
}
