<?php

declare(strict_types=1);

namespace App\Core\Mail\Domain;

/** Delivery state of a MailIntent (R-95-51); stored as a plain string column. */
enum MailIntentStatus: string
{
    case Queued = 'queued';
    case Sending = 'sending';
    case Accepted = 'accepted';
    case Unknown = 'unknown';
    case Failed = 'failed';

    /** The record that asked for the mail no longer wants it (a revoked or expired invitation): never sent, payload dropped. */
    case Cancelled = 'cancelled';
}
