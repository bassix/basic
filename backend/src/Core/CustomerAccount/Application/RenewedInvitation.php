<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Identity\Application\Area\IssuedLink;
use App\Core\Shared\Application\NotificationRequest;

/** An invitation somebody gets again: the link that is not stored yet, and its mail. */
final readonly class RenewedInvitation
{
    public function __construct(public string $accountId, public IssuedLink $link, public NotificationRequest $mail, public \DateTimeImmutable $at)
    {
    }
}
