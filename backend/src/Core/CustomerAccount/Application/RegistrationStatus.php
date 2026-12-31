<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** Who ended a registration decides whether its holder may take it up again: the clock (`expired`) or staff (`trash`). */
enum RegistrationStatus: string
{
    case Pending = 'pending';
    case Expired = 'expired';
    case Trash = 'trash';
}
