<?php

declare(strict_types=1);

namespace App\Core\Shared\Domain;

enum TreeChildPolicy
{
    case MoveUp;
    case Reassign;
}
