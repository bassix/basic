<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Invitation;

interface Invitations
{
    /** First successful address confirmation or invitation acceptance; absent for pre-existing accounts. */
    public function confirmedAt(string $userId): ?\DateTimeImmutable;

    /** Latest invitation date, unaffected by registration confirmations or subsequent address changes. */
    public function invitedAt(string $userId): ?\DateTimeImmutable;

    /** Scalar ownership proof for export, without retaining complete link entities for an unbounded history. */
    public function emailChangeConfirmed(string $recordId, string $userId): bool;

    /** Persists without flushing, so the invitation commits with the account and the mail of the caller's transaction. */
    public function add(Invitation $invitation): void;

    /** Writes the changes of an invitation read through this port. */
    public function save(Invitation $invitation): void;

    /** Reads the stored row, never an object kept earlier: the acceptance re-checks under the account lock. */
    public function byTokenHash(string $tokenHash): ?Invitation;

    public function byId(string $id): ?Invitation;

    /** @return list<Invitation> the invitations of the account that are neither accepted nor revoked, expired ones included */
    public function openFor(string $userId): array;

    /** Removes every invitation of the account, whatever its state (account deletion, #592); a queued invitation mail is then cancelled by its guard. */
    public function deleteFor(string $userId): void;

    /** The newest invitation of the account, whatever its state (the user list, R-32-34). */
    public function latestFor(string $userId): ?Invitation;
}
