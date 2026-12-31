<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\EraseAccount;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;

/**
 * The deliberate erasure of a record of an area with its own accounts (plan 31, R-31-60, R-31-98, R-31-99), published
 * for the customer area: Identity's erasure ledger, which a restore replays, and the mails that belong to the record.
 * Both run inside the caller's transaction and under its locks.
 */
final readonly class AreaErasures
{
    public function __construct(private EraseAccount $erase)
    {
    }

    /**
     * Notes the id for the replay after a restore. The ledger is a file: an entry whose transaction is rolled back
     * stays, and the record it names is erased by the next replay.
     *
     * @param ?int $wait seconds to wait for the lease of the mail volume; null for the half minute of staff work
     *
     * @throws Rejected 503 `store_unavailable` when the ledger cannot be written; the caller's transaction ends with it
     */
    public function record(string $id, ?int $wait = null): void
    {
        try {
            $this->erase->record($id, $wait);
        } catch (Rejected $refusal) {
            throw $refusal;
        } catch (\RuntimeException $failure) {
            throw new Rejected(Rejection::StoreUnavailable, previous: $failure);
        }
    }

    /**
     * Every mail of the record: the ones that carry its id as owner and the neutral notices that a private record ties
     * to it. A queued one is cancelled. A block of an address stays; it loses the name once nobody has a reason to know the
     * address any more. So the record goes before its mails, and its links with it.
     *
     * @param ?string $address  the one of a record that goes itself: in a replay its mails can be empty already
     * @param bool    $filesNow false in a request of a visitor: the job of every minute deletes the mail files then
     */
    public function forgetMails(string $id, ?string $address = null, bool $filesNow = true): void
    {
        $this->erase->forgetMails($id, $address, $filesNow);
    }
}
