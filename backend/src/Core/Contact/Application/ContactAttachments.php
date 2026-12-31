<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactAttachment;

interface ContactAttachments
{
    public function add(ContactAttachment $attachment): void;

    /** Pending (unclaimed, unexpired) uploads of one owner. */
    public function pendingOf(string $ownerHash, \DateTimeImmutable $since): int;

    /** Bytes of all pending uploads: the global quota. */
    public function pendingBytes(\DateTimeImmutable $since): int;

    /**
     * Include claimed uploads so an identical retry can match. Only claim() can assign a pending upload.
     *
     * @param list<string> $tokens
     *
     * @return list<string> IDs belonging to this form session
     */
    public function ownedIds(array $tokens, string $ownerHash): array;

    /**
     * Attaches the pending uploads of these tokens to a stored request, each token exactly once. A token that is
     * unknown, expired, used, or owned by another form session fails the whole claim with the same refusal.
     *
     * @param list<string> $tokens the upload tokens as the visitor holds them
     *
     * @throws \App\Core\Shared\Application\Rejected `validation`, field `attachments`, code `invalid`
     */
    public function claim(array $tokens, string $ownerHash, string $contactId, \DateTimeImmutable $since): void;

    /** @return list<ContactAttachmentView> */
    public function forContact(string $contactId): array;

    /** The attachment of this very request, or null: another request's attachment is as unknown as a missing one. */
    public function find(string $contactId, string $id): ?ContactAttachment;

    /** Deletes the rows now and the files once the surrounding transaction commits (retention with the request). */
    public function removeForContact(string $contactId): void;

    /** Deletes pending uploads created before the instant, and stored files without a row older than it. */
    public function purge(\DateTimeImmutable $before): int;
}
