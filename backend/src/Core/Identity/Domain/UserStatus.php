<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/** Account state (R-32-10): `pending` until an invitation is accepted, `active` may log in, `deactivated` requires explicit reactivation; `trash` is undoable to its prior state. */
enum UserStatus: string
{
    case Pending = 'pending';
    case Active = 'active';
    case Deactivated = 'deactivated';
    case Trash = 'trash';
}
