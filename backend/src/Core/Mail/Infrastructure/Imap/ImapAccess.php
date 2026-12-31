<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

/** Everything that signs in to one mailbox. It holds the opened password: hand it on directly and never log it. */
final readonly class ImapAccess
{
    public function __construct(public string $host, public string $port, public string $flags, public string $username, #[\SensitiveParameter] public string $password)
    {
    }
}
