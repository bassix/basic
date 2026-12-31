<?php

declare(strict_types=1);

namespace App\Core\Identity\Domain;

/**
 * Private erasure evidence for unmarked identity mail, independent of credentials. Never a mail context marker or export
 * source: neutral notices must not disclose account existence (R-95-15). No address, name or token is retained here.
 */
class ResetMailRecord
{
    // The owner table, independent of the sign-in entry: `admin` is app_user, `account` customer_account, `person`
    // customer and `signup` customer_registration (plan 31, R-31-109).
    public function __construct(
        public readonly string $id,
        public readonly string $userId,
        public readonly string $entry = 'admin',
    ) {
    }
}
