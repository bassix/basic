<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailIntent;

/** Narrow source identity published to other contexts; no transport or retained content. */
final readonly class MailResendReference
{
    public function __construct(public string $occasion, public string $recordId, public string $role, public string $address)
    {
    }

    public static function fromIntent(MailIntent $intent): self
    {
        return new self($intent->occasion, $intent->recordId, $intent->role, $intent->address);
    }
}
