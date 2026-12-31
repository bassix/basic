<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

/** The private bytes of attachments, addressed by the generated ID alone; no name, path or URL of a client ever reaches it. */
interface ContactAttachmentFiles
{
    /** Copies at most `$limit` bytes of a local file into private storage (mode 0600) and returns the stored size. */
    public function put(string $id, string $source, int $limit): int;

    /** The absolute path of a stored file, or null when it is missing. */
    public function path(string $id): ?string;

    public function remove(string $id): void;

    /** @return list<string> IDs of stored files last changed before the instant (orphan candidates) */
    public function idsBefore(\DateTimeImmutable $before): array;

    /** True if at least `$bytes` plus the reserve are free. */
    public function hasRoom(int $bytes): bool;
}
