<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** Durable private deletion outcomes outside the DB backup; no request content or staff data. */
interface ContactDeletionLedger
{
    /** Path of the live journal paired with the current database. */
    public function livePath(): string;

    /** Append a pending record before the database deletion, returning its unique operation ID. */
    public function beginDeletion(string $contactId, \DateTimeImmutable $at): string;

    /** Append an outcome only after a successful database commit. */
    public function markCommitted(string $operationId): void;

    /** Append an outcome when work failed before the database commit was attempted. */
    public function markAborted(string $operationId): void;

    /**
     * Validate the entire provided private ledger before replaying any deletion; unresolved operations fail closed.
     *
     * @return list<string> unique request IDs
     */
    public function entriesFrom(string $path): array;

    /** @return array<string, string> pending operation ID => contact ID */
    public function pendingFrom(string $path): array;
}
