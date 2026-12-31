<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

/** The states of a customer account (plan 31, 4.1 and 8.2). A stored value outside this list is no state: nothing acts on it. */
enum AccountState: string
{
    /** Staff invited the customer; there is no password yet. */
    case Invited = 'invited';
    case Active = 'active';
    case Deactivated = 'deactivated';
}
