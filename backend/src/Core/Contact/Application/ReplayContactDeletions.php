<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\Recovery\JournalReplay;

/** Apply a validated external deletion ledger after restoring an older database, before workers are started. */
final readonly class ReplayContactDeletions implements JournalReplay
{
    public function __construct(private ContactDeletionLedger $ledger, private ContactRequests $requests)
    {
    }

    public function __invoke(string $path): int
    {
        $ids = $this->ledger->entriesFrom($path);
        $removed = 0;

        foreach ($ids as $id) {
            $request = $this->requests->get($id);

            if (!$request instanceof \App\Core\Contact\Domain\ContactRequest) {
                continue;
            }
            $this->requests->remove($request);
            ++$removed;
        }

        return $removed;
    }

    public function validate(string $path): void
    {
        $this->ledger->pendingFrom($path);
    }
}
