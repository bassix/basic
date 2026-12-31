<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Domain\LinkPurpose;

/**
 * The link records of one area whose accounts are not staff accounts (plan 31, section 11): rows of `invitation` with
 * the entry of that area. Published for the customer area. No method reads or changes a row of another entry.
 */
interface AreaLinks
{
    /**
     * Stores a link and revokes every older open link of the same purpose of this account. The caller runs it inside
     * its transaction and under the lock of the account.
     */
    public function replace(
        string $id,
        string $accountId,
        LinkPurpose $purpose,
        ?string $newEmail,
        string $tokenHash,
        int $securityVersion,
        \DateTimeImmutable $expiresAt,
        \DateTimeImmutable $now,
    ): void;

    public function byHash(LinkPurpose $purpose, string $tokenHash): ?AreaLink;

    public function byId(string $id): ?AreaLink;

    /** Uses an open link once; false when it was used or replaced in the meantime. */
    public function consume(string $id, \DateTimeImmutable $now): bool;

    /** Revokes the open links of this purpose of the account, in one statement. Inside the caller's transaction. */
    public function revoke(string $accountId, LinkPurpose $purpose, \DateTimeImmutable $now): void;

    /**
     * The newest link of this purpose of each account, open or not.
     *
     * @param list<string> $accountIds
     *
     * @return array<string, AreaLink> by account; one without a link is left out
     */
    public function newest(LinkPurpose $purpose, array $accountIds): array;

    /** Revokes every open link of the account, whatever its purpose, and its open password resets. Inside the caller's transaction. */
    public function revokeAll(string $accountId, \DateTimeImmutable $now): void;

    /** Removes every link and password reset of the account, used ones too: a row can hold an address. Permanent deletion only. */
    public function erase(string $accountId): void;

    /**
     * The record of the last request of this purpose the account made at this security version, while it is unused,
     * not replaced and not expired; with or without a target.
     */
    public function standing(string $accountId, LinkPurpose $purpose, int $securityVersion, \DateTimeImmutable $now): ?AreaLink;
}
