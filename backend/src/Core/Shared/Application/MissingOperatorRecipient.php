<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

/** Only an explicit marker can request a failure record with no destination. */
enum MissingOperatorRecipient
{
    case Missing;
}
