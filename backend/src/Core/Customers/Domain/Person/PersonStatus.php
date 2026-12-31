<?php

declare(strict_types=1);

namespace App\Core\Customers\Domain\Person;

enum PersonStatus: string
{
    case Active = 'active';
    case Trash = 'trash';
}
