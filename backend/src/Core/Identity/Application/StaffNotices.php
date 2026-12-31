<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

interface StaffNotices
{
    /**
     * Take the account lock before entering the mail admission transaction.
     *
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    public function within(\Closure $work, ?string $accountId = null): mixed;

    /**
     * Call inside within(). A full queue throws so the entire transaction rolls back.
     *
     * @param array<string, string> $fields
     * @param ?string               $recordId what the mail is about, one mail for each; without it nothing finds the mail again when its subject is erased
     *
     * @return bool false if the account no longer exists
     */
    public function queue(string $accountId, string $occasion, array $fields, ?string $recordId = null): bool;
}
