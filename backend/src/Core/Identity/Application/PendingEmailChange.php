<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;

/** Read the reminder only for the authenticated owner, never for a public session probe. */
final readonly class PendingEmailChange
{
    public function __construct(private Invitations $links, private Clock $clock)
    {
    }

    public function __invoke(Account $account): bool
    {
        $now = $this->clock->now();

        return array_any($this->links->openFor($account->id), static fn (Invitation $link): bool => LinkPurpose::EmailChange->value === $link->purpose && $link->securityVersion === $account->securityVersion && $now < $link->expiresAt);
    }
}
