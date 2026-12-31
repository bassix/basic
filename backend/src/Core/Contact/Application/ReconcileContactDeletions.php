<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

use App\Core\Shared\Application\Recovery\DeletionOutcomes;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/** Resolve interrupted journal operations against the matching live or archive database. */
final readonly class ReconcileContactDeletions implements DeletionOutcomes
{
    public function __construct(private ContactDeletionLedger $ledger, private ContactRequests $requests, #[Autowire(service: 'app.limiter_lock_factory')] private LockFactory $locks)
    {
    }

    /** @return array{count: int, aborted: list<string>} */
    public function __invoke(): array
    {
        $lock = $this->locks->createLock(SubmitContactRequest::LOCK, SubmitContactRequest::LOCK_TTL);
        $lock->acquire(true);

        try {
            $path = $this->ledger->livePath();
            $pending = $this->ledger->pendingFrom($path);
            $outcomes = $this->resolve($pending);
            $aborted = [];

            foreach ($outcomes as $operationId => $committed) {
                if ($committed) {
                    $this->ledger->markCommitted($operationId);
                } else {
                    $this->ledger->markAborted($operationId);
                    $aborted[] = $pending[$operationId];
                }
            }

            $this->ledger->entriesFrom($path);

            return ['count' => count($outcomes), 'aborted' => $aborted];
        } finally {
            $lock->release();
        }
    }

    public function outcomes(string $path): array
    {
        return $this->resolve($this->ledger->pendingFrom($path));
    }

    /**
     * @param array<string, string> $pending operation ID to contact ID
     *
     * @return array<string, bool>
     */
    private function resolve(array $pending): array
    {
        $outcomes = [];

        foreach ($pending as $operationId => $contactId) {
            $outcome = $this->requests->deletionOutcome($contactId);

            if (null === $outcome) {
                throw new \RuntimeException('Contact deletion cannot be reconciled from the original database.');
            }
            $outcomes[$operationId] = $outcome;
        }

        return $outcomes;
    }
}
