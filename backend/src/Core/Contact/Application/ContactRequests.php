<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Shared\Application\CustomerFilter;

interface ContactRequests
{
    /** Flushes at once: the row exists inside the caller's transaction, not at an unrelated later flush (R-31-03). */
    public function add(ContactRequest $request): void;

    public function get(string $id): ?ContactRequest;

    /** Reads current state under the parent lock inside a writing transaction. */
    public function getForMutation(string $id): ?ContactRequest;

    /** The public deletion flow; checks Trash under the same lock as durable removal. */
    public function purgeTrashed(string $id): void;

    /**
     * @param list<string> $ids
     *
     * @return list<string> the live (not trashed) IDs, in one read
     */
    public function existingIds(array $ids): array;

    /** Writes the changes of a loaded request at once. */
    public function save(ContactRequest $request): void;

    public function remove(ContactRequest $request): void;

    /** Original live DB evidence: true=committed tombstone, false=request still present, null=unresolved. */
    public function deletionOutcome(string $id): ?bool;

    /**
     * Moves a `spam` request to `new` in one conditional write, so of concurrent releases exactly one succeeds (R-95-13);
     * a request already loaded is detached, so the next get() reads the new status.
     *
     * @return bool false when the request is missing or not `spam`
     */
    public function release(string $id): bool;

    /** @return list<ContactRequest> globally ordered and filtered before paging */
    public function page(ContactRequestStatus|string|null $status, int $offset, int $limit, string $sort, string $direction, ?string $search, ?\DateTimeImmutable $from, ?\DateTimeImmutable $to, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): array;

    public function matchingCount(ContactRequestStatus|string|null $status, ?string $search, ?\DateTimeImmutable $from, ?\DateTimeImmutable $to, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): int;

    /** @return array<value-of<ContactRequestStatus>, int> the number of matching requests per status, every status present */
    public function countByStatus(?string $search = null, ?\DateTimeImmutable $from = null, ?\DateTimeImmutable $to = null, string $assignment = 'team', ?string $actorId = null, ?CustomerFilter $customer = null): array;

    /** @return int the number of trashed `spam` requests received or last restored before the given instant (R-31-05, R-95-17) */
    public function trashSpamBefore(\DateTimeImmutable $before): int;

    public function unassignStaff(string $userId): void;
}
