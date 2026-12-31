<?php

declare(strict_types=1);

namespace App\Core\Shared\Application\AntiSpam;

/**
 * Outcome of the anti-spam chain. The value is the safe word of the abuse log record; the response contract (R-31-02) is
 * `ok`, `dropped` and `spam` 202 (identical to the outside, R-95-10), `rate_limited` and `budget_exceeded` 429 with
 * `Retry-After`, `expired` 422 `token_expired`, `invalid` 422 (`token_invalid`, or the violations of the validator).
 */
enum Result: string
{
    case Ok = 'ok';
    case Dropped = 'dropped';
    case Spam = 'spam';
    case RateLimited = 'rate_limited';
    case BudgetExceeded = 'budget_exceeded';
    case Expired = 'expired';
    case Invalid = 'invalid';
}
