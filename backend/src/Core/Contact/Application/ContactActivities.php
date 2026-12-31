<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactActivity;

interface ContactActivities
{
    public function add(ContactActivity $activity): void;

    public function get(string $id): ?ContactActivity;

    /** @return list<ContactActivity> */
    public function page(string $contactId, int $offset, int $limit): array;

    /**
     * @param ?ConversationEntry $before an entry: only what is older than it is counted and paged. A place in the thread stays
     *                                   where it is when somebody adds an entry; a number of entries from the end does not (#3012).
     *
     * @return ?array{items:list<ContactActivity|\App\Core\Contact\Domain\ContactReply>,total:int} null for an entry the reader does not see in this conversation
     */
    public function conversation(string $contactId, int $page, int $limit, bool $withReplies, ?ConversationEntry $before = null): ?array;

    public function latestIncomingId(string $contactId): ?string;

    public function count(string $contactId): int;

    public function removeForContact(string $contactId): void;

    public function forgetAuthor(string $userId): void;
}
