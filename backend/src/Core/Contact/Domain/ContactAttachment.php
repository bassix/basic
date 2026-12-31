<?php

declare(strict_types=1);

namespace App\Core\Contact\Domain;

/**
 * A file a visitor attached to a contact request (#1027). It is `pending` (no `contactId`) from the upload until the
 * request that names its token is stored, then it belongs to that request and leaves with it (retention). The ID is
 * internal and names the stored file; the visitor only ever holds the random upload token, of which only the hash is
 * kept. The name is display text of the client, sanitized, and never part of a path or a header.
 */
class ContactAttachment
{
    public function __construct(
        public readonly string $id,
        public readonly string $tokenHash,
        public readonly string $ownerHash,
        public readonly string $name,
        public readonly string $mime,
        public readonly int $bytes,
        public readonly \DateTimeImmutable $createdAt,
        public ?string $contactId = null,
    ) {
    }
}
