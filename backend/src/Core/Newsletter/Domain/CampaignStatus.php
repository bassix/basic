<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Domain;

/** R-30-30: `draft` is editable; `sent`, `cancelled` are final; `scheduled`, `sending` and `paused` are frozen (an edit of a scheduled campaign returns it to `draft`). */
enum CampaignStatus: string
{
    case Draft = 'draft';
    case Scheduled = 'scheduled';
    case Sending = 'sending';
    case Paused = 'paused';
    case Sent = 'sent';
    case Cancelled = 'cancelled';
}
