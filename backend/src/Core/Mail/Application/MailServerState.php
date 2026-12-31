<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailAccount;

/** Remembers that the mail server of an account does not answer: the worker leaves it alone, and the operator can see why. */
interface MailServerState
{
    public function silent(MailAccount $account): void;

    public function answered(MailAccount $account): void;

    /** True for a short time after the last vain attempt: whoever does not have to ask now waits. */
    public function pausing(MailAccount $account): bool;

    /** True until the server answers again. False as well when nobody has asked for a while, because then nobody knows. */
    public function isSilent(MailAccount $account): bool;
}
