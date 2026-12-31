<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\PasswordResetRequest;

interface PasswordResetRequests
{
    /** @return iterable<string> retained business keys proving the recipient's account, oldest first */
    public function mailRecordIds(string $userId): iterable;

    /** Persists without flushing, so the request commits with its mail in the caller's transaction. */
    public function add(PasswordResetRequest $request): void;

    /** Writes the changes of a request read through this port. */
    public function save(PasswordResetRequest $request): void;

    /** Reads the stored row, never an object kept earlier: the reset re-checks under the account lock. */
    public function byTokenHash(string $tokenHash): ?PasswordResetRequest;

    /** Reads the current stored request for the mail worker, never an object kept for an earlier message. */
    public function byId(string $id): ?PasswordResetRequest;

    /** Removes every reset request of the account (account deletion, #592); the mail worker cancels queued reset mails. */
    public function deleteFor(string $userId): void;

    /** Consumes open links without removing their metadata when customer access closes. */
    public function invalidateFor(string $userId, \DateTimeImmutable $at): void;

    /** Whether a link was requested since the time; website subjects use account: before the id, admin subjects keep the id. */
    public function requestedSince(string $userId, \DateTimeImmutable $since): bool;
}
