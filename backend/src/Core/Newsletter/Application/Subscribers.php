<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Newsletter\Domain\Subscriber;

interface Subscribers
{
    /** The address is compared in lowercase. */
    public function byEmail(string $email): ?Subscriber;

    /**
     * @param list<string> $addresses in lower case
     *
     * @return list<string> those of them that a subscriber has, in every state
     */
    public function emailsAmong(array $addresses): array;

    public function byId(string $id): ?Subscriber;

    public function byConfirmHash(string $hash): ?Subscriber;

    /** Persists a new or changed subscriber. */
    public function save(Subscriber $subscriber): void;

    /** Stages a new subscriber without writing; `flushAndClear()` writes the staged rows and empties the unit of work (batch import). */
    public function stage(Subscriber $subscriber): void;

    public function flushAndClear(): void;

    public function remove(Subscriber $subscriber): void;

    /** @return list<Subscriber> `pending` subscribers that never confirmed and whose last confirmation mail is older than `$before`; rows nobody mailed yet go when created before `$unmailedBefore` (imports, a long backstop) or, for a sign-up form row, before `$signupBefore` (a stranger's address is not kept long). Staff restoration restarts the applicable period from `restoredAt`. A person who once consented is never moved by retention. */
    public function pendingSince(\DateTimeImmutable $before, \DateTimeImmutable $unmailedBefore, \DateTimeImmutable $signupBefore, int $limit, ?string $id = null): array;

    /**
     * An id restricts the selection to that subscriber and discards any managed copy loaded before admission.
     *
     * @return list<Subscriber> `pending` subscribers nobody mailed yet, oldest first, with consent from this source
     */
    public function unmailed(int $limit, string $source, ?string $id = null): array;

    /** @return int the confirmation mails queued since (the latest one of each subscriber) to subscribers whose consent record has that source; counts toward the newsletter quota */
    public function mailedSince(\DateTimeImmutable $since, string $source): int;

    /** @return int the `pending` subscribers nobody mailed yet whose consent record has that source */
    public function countUnmailed(string $source): int;

    public function count(): int;
}
