<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

/** One account table, two independently authorised directories. */
enum AccountKind
{
    case Staff;
    case Customer;
}
