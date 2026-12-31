<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use Symfony\Component\Security\Core\User\UserInterface;

/** One authenticated account, with the same action rules for staff and customers. */
interface AccountIdentity extends UserInterface
{
    public function isActive(): bool;
}
