<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

enum Disclosure
{
    case Policy;
    case Section;
    case Usage;
}
