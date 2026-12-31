<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

final class MailAccountUnavailable extends \RuntimeException
{
    public function __construct(public readonly string $reason)
    {
        parent::__construct($reason);
    }
}
