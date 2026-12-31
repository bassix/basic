<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactReply;
use App\Core\Mail\Application\InboundMessage;

interface ContactReplies
{
    public function get(string $id): ?ContactReply;
    public function add(ContactReply $reply): void;

    /**
     * @param list<string> $ids
     *
     * @return array<string,string> reply ID => parent enquiry ID, in one read
     */
    public function contactIds(array $ids): array;

    /** @return list<ContactReply> */
    public function page(string $contactId, int $offset, int $limit): array;
    public function count(string $contactId): int;

    public function inboundExists(string $sourceKey, int $uidValidity, InboundMessage $message, string $messageIdHash, string $contactId): bool;

    /** Removes local content and linked mail payloads in the caller's transaction. */
    public function removeForContact(string $contactId): void;

    public function cancelQueuedForContact(string $contactId): void;

    public function forgetAuthor(string $userId): void;
}
