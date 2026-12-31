<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\AccountExportBudget;
use App\Core\Identity\Application\AccountMessages;
use App\Core\Shared\Application\Rejected;

/**
 * What Identity adds to the data export of an area with its own accounts (plan 31, sections 7 and 13): the window of the
 * acting account and the mails of the exported one.
 */
final readonly class AccountExports
{
    public function __construct(private AccountExportBudget $budget, private AccountMessages $messages)
    {
    }

    /**
     * L-EXPORT. The key is the id of the account that acts, a customer or a staff member, so nobody spends the window of
     * somebody else (R-31-48).
     *
     * @throws Rejected 429 after five exports an hour, 503 without the limiter store
     */
    public function admit(string $actingAccountId): void
    {
        $this->budget->admit($actingAccountId);
    }

    /** @return iterable<array{kind: string, sentAt: string}> those asked for after `$since`, null for all */
    public function messages(string $accountId, ?\DateTimeImmutable $since = null): iterable
    {
        return $this->messages->of($accountId, $since);
    }
}
