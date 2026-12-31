<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Exclude;

/** Per-import session; only receipts establish ownership, never labels, bytes or predictable IDs. */
#[Exclude]
final class QaVolumeProgress extends QaVolumeReadProgress
{
    private bool $writable = false;

    /** @param \Closure(): void $fence */
    public function __construct(EntityManagerInterface $entities, private readonly Transaction $transaction, private readonly \Closure $fence)
    {
        parent::__construct($entities);
    }

    public function start(QaVolumePlan $plan, QaVolumeAdmission $admission): void
    {
        $admission->requireWriting();
        $this->record(self::PREFIX . 'a:' . $plan->anchor->format('Ymd\THis.u\Z'));
        $this->writable = true;
    }

    /** Database-only batches and their receipt share the existing transaction owner.
     *
     * @param callable(): void $write */
    public function database(string $identity, callable $write): void
    {
        if (str_starts_with($identity, 'step:')) {
            throw new \InvalidArgumentException('QA item identities cannot use the step namespace.');
        }
        $this->databaseReceipt($identity, $write);
    }

    /**
     * Reserve before filesystem work. Cleanup is idempotent and removes only temporary work, retaining originals.
     * Bounded adopters retain Page route -> media lock ordering and verify incomplete identity/natural keys again.
     *
     * @param callable(): void $write
     * @param callable(): void $cleanup
     */
    public function filesystem(string $identity, callable $write, callable $cleanup): void
    {
        if (str_starts_with($identity, 'step:')) {
            throw new \InvalidArgumentException('QA item identities cannot use the step namespace.');
        }
        $this->requireOwnCommit();

        if (!$this->writable) {
            throw new \LogicException('QA writes require completed preflight and backup admission.');
        }

        if ('complete' === $this->state($identity)) {
            return;
        }
        $this->record($this->key('r', $identity));

        try {
            ($this->fence)();
            $write();
        } finally {
            $cleanup();
        }
        $this->database($identity, static function (): void {});
    }

    public function finish(): void
    {
        foreach (QaVolumeLoader::STEPS as $step) {
            if ('complete' !== $this->state('step:' . $step)) {
                throw new \LogicException('QA profile steps are incomplete.');
            }
        }
        $reserved = $this->entities->createQuery('SELECT f.id FROM ' . FixtureLoad::class . ' f WHERE f.id LIKE :prefix')->setParameter('prefix', self::PREFIX . 'r:%')->getSingleColumnResult();

        foreach ($reserved as $id) {
            if (!\is_string($id) || !$this->has(self::PREFIX . 'd:' . substr($id, \strlen(self::PREFIX) + 2))) {
                throw new \LogicException('QA profile items are incomplete.');
            }
        }
        $this->record(self::PREFIX . 'complete');
    }

    /** @param callable(): void $write */
    private function databaseReceipt(string $identity, callable $write): void
    {
        if (!$this->writable) {
            throw new \LogicException('QA writes require completed preflight and backup admission.');
        }

        if ('complete' === $this->state($identity)) {
            return;
        }
        ($this->fence)();
        $this->transaction->runWriting(function () use ($identity, $write): void {
            $write();
            ($this->fence)();
            $this->entities->persist(new FixtureLoad($this->key('d', $identity)));
        });
    }

    private function record(string $key): void
    {
        $this->requireOwnCommit();
        ($this->fence)();
        $this->transaction->runWriting(function () use ($key): void {
            if (!$this->has($key)) {
                $this->entities->persist(new FixtureLoad($key));
            }
        });
    }

    private function requireOwnCommit(): void
    {
        if ($this->entities->getConnection()->isTransactionActive()) {
            throw new \DomainException('QA volume refused: filesystem reservations require an independent database commit.');
        }
    }
}
