<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

/**
 * Processing state of a contact request (R-32-24); stored as a plain string column. `new`, `read` and `done` are the
 * inbox; `spam` is the quarantine of R-95-13, which a request leaves only through the release.
 */
enum ContactRequestStatus: string
{
    case New = 'new';
    case Read = 'read';
    case Done = 'done';
    case Spam = 'spam';
    case Trash = 'trash';

    /** The states a status change may set or leave: new, read and done; quarantine and Trash have explicit actions. */
    public function isInbox(): bool
    {
        return \in_array($this, [self::New, self::Read, self::Done], true);
    }
}
