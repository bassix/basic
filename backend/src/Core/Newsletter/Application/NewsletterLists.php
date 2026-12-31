<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\NewsletterList;

/** The lists and who is on them (R-30-21). Never the address of a member. */
interface NewsletterLists
{
    /** @return list<NewsletterList> ordered by key */
    public function all(): array;

    public function byId(string $id): ?NewsletterList;

    /** Lock and re-read the list in a writing transaction; callers lock multiple ids in sorted order. */
    public function byIdForWriting(string $id): ?NewsletterList;

    public function byKey(string $key): ?NewsletterList;

    public function save(NewsletterList $list): void;

    /** Removes the list and every membership of it. */
    public function remove(NewsletterList $list): void;

    /** @return array<string, array{members: int, confirmed: int}> per list id; all members and those with confirmed status, including demo subscribers */
    public function counts(): array;

    /** @return list<string> the ids of the lists the subscriber is on */
    public function listsOf(string $subscriberId): array;

    /**
     * Makes the subscriber a member of exactly these lists (ids that exist).
     *
     * @param list<string> $listIds
     */
    public function replace(string $subscriberId, array $listIds, \DateTimeImmutable $now): void;

    /** Stages a membership without writing; the caller flushes (batch import). */
    public function stage(string $listId, string $subscriberId, \DateTimeImmutable $now): void;

    /** The erasure of a person. */
    public function removeOfSubscriber(string $subscriberId): void;
}
