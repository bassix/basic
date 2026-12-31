<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/**
 * What a one-time link may do (R-95-35): an invitation sets the first password of a `pending` account, a reset the
 * password of an `active` one. The purpose is part of the stored token hash, so a token of one purpose never matches
 * a record of the other. Invitations, registration confirmations and address changes last 48 hours; resets last 60 minutes.
 */
enum LinkPurpose: string
{
    case Invite = 'invite';
    case Reset = 'reset';
    case Confirm = 'confirm';
    case EmailChange = 'email_change';

    /** Seconds from issue to expiry. */
    public function lifetime(): int
    {
        return match ($this) {
            self::Invite, self::Confirm, self::EmailChange => 172800,
            self::Reset                                    => 3600,
        };
    }
}
