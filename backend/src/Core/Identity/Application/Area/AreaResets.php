<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

/**
 * The password resets of one area whose accounts are not staff accounts (plan 31, 4.1 and R-31-35): rows of
 * `password_reset_request` with the entry of that area. A link comes back as an `AreaLink` of the purpose `reset`. No
 * method reads or changes a row of another entry.
 */
interface AreaResets
{
    /** Stores a link and ends every older open one of the account. Inside the caller's transaction and lock. */
    public function replace(string $id, string $accountId, string $tokenHash, int $securityVersion, \DateTimeImmutable $expiresAt, \DateTimeImmutable $now): void;

    public function byHash(string $tokenHash): ?AreaLink;

    public function byId(string $id): ?AreaLink;

    /** Uses an open link once; false when it was used or replaced in the meantime. */
    public function consume(string $id, \DateTimeImmutable $now): bool;

    /** Ends every open link of the account. Inside the caller's transaction and lock. */
    public function endAll(string $accountId, \DateTimeImmutable $now): void;

    /** Whether the account got a link since this time that is still open: not used, not replaced and not ended. */
    public function openSince(string $accountId, \DateTimeImmutable $since): bool;
}
