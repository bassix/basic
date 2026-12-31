<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Domain\Settings;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;

/** Complete-profile coordinator; invoked only by the explicit QA command. */
final readonly class QaVolumeLoader
{
    public const array STEPS = ['contacts-newsletter', 'campaign-history', 'media-pages'];
    public const string LOCK = 'qa-volume-import';

    public function __construct(private QaVolumeAdmission $admission, private EntityManagerInterface $entities, private Transaction $transaction, private Clock $clock, #[Autowire(service: 'app.qa_volume_lock_factory')] private LockFactory $locks)
    {
    }

    /**
     * Each bounded preflight checks ALL planned IDs and natural keys (addresses, lists/media, folders, slugs/routes).
     * Completed items are authoritative even after edits/deletions/lifts. Incomplete reservations alone do not prove
     * an existing row is owned: adopters must reject foreign/ambiguous rows, including collisions during recovery.
     * No media lock surrounds admission: backup acquires it itself. Adopters use the item APIs for every write.
     *
     * @param array<string, array{check: callable(QaVolumePlan, QaVolumeReadProgress): void, write: callable(QaVolumePlan, QaVolumeProgress): void}> $steps
     *
     * @return bool false for an unchanged completed rerun
     */
    public function load(string $target, bool $confirmed, array $steps): bool
    {
        if ($this->entities->getConnection()->isTransactionActive()) {
            throw new \DomainException('QA volume refused: import requires ownership of database commits.');
        }
        $this->admission->admit($target);

        if (!$confirmed || \count($steps) !== \count(self::STEPS) || [] !== array_diff(self::STEPS, array_keys($steps))) {
            throw new \DomainException('QA volume refused: confirmation and all profile adopters required.');
        }
        $lock = $this->locks->createLock(self::LOCK, 900, autoRelease: false);

        if (!$lock->acquire()) {
            throw new \DomainException('QA volume refused: another import is running.');
        }

        try {
            // Synchronous backup/adopter callbacks cannot heartbeat a lease. Fail before invoking any of them.
            // A shared non-expiring store is required until cancellable callbacks or a heartbeat are available.
            if (null !== $lock->getRemainingLifetime()) {
                throw new \DomainException('QA volume refused: expiring import locks cannot protect blocking work.');
            }
            $progress = new QaVolumeReadProgress($this->entities);
            $plan = $progress->plan($this->clock->now());

            if ($progress->completed()) {
                foreach (self::STEPS as $name) {
                    if ('complete' !== $progress->state('step:' . $name)) {
                        throw new \DomainException('QA volume refused: incomplete profile receipts.');
                    }
                }

                return false;
            }

            $seeds = $this->admission->requiredSeeds();

            if (null === $this->entities->find(Settings::class, 1) || array_any(array_keys($seeds), fn (string $id): bool => null === $this->entities->find(FixtureLoad::class, $id))) {
                throw new \DomainException('QA volume refused: initialize ' . implode(' and ', ['site settings', ...array_values($seeds)]) . ' with app:seed first.');
            }

            foreach (self::STEPS as $name) {
                $lock->refresh();
                $steps[$name]['check']($plan, $progress);
            }
            // Reinspect on every recovery attempt, before any further ownership or business write.
            $this->admission->write($target, $confirmed, function () use ($steps, $plan, $lock): void {
                $lock->refresh();
                $progress = new QaVolumeProgress($this->entities, $this->transaction, static fn () => $lock->refresh());
                $progress->start($plan, $this->admission);

                foreach (self::STEPS as $name) {
                    if ('complete' !== $progress->state('step:' . $name)) {
                        $steps[$name]['write']($plan, $progress);
                        // Only the loader can complete profile steps; adopters receive item writes only.
                        $this->transaction->runWriting(function () use ($name, $lock): void {
                            $lock->refresh();
                            $key = rtrim(strtr(base64_encode(hash('sha256', 'step:' . $name, true)), '+/', '-_'), '=');
                            $this->entities->persist(new FixtureLoad(QaVolumePlan::OWNER . ':d:' . $key));
                        });
                    }
                }
                $progress->finish();
            });

            return true;
        } finally {
            $lock->release();
        }
    }
}
