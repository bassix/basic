<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Scheduler;

use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\SaveAccessChange;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/**
 * Retention runs even while the module is off. Only an operator deletes from the trash.
 *
 * The same daily run deletes the expired session rows of both areas. Each handler collects its own table only on
 * requests of its area, so the rows of a customer area that is switched off would stay (R-31-59).
 */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class TrashPendingRegistrationsTask
{
    public function __construct(
        private EntityManagerInterface $em,
        private Users $users,
        private Invitations $links,
        private SaveAccessChange $changes,
        private Clock $clock,
        private Transaction $transaction,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private SessionRows $sessions,
    ) {
    }

    public function __invoke(): void
    {
        foreach (SessionRows::TABLES as $table) {
            $this->sessions->removeExpired($table);
        }
        $now = $this->clock->now();
        $cutoff = $now->modify('-14 days');
        // Select ids only: a long-lived worker must not retain every pending entity.
        $ids = $this->em->createQuery('SELECT u.id FROM ' . User::class . ' u WHERE u.status = :status AND u.registeredAt <= :cutoff')
            ->setParameter('status', UserStatus::Pending)->setParameter('cutoff', $cutoff, 'datetime_immutable')->getSingleColumnResult();

        foreach ($ids as $id) {
            if (!\is_string($id)) {
                throw new \LogicException('An account id must be a string.');
            }
            $lock = $this->locks->createLock(AcceptInvitation::lockKey($id));
            $lock->acquire(true);

            try {
                $user = $this->users->byId($id);

                if (!$user instanceof User
                    || !$user->wasRegistered()
                    || UserStatus::Pending !== $user->status()
                    || $user->registeredAt() > $cutoff
                    || [Profile::Customer] !== $user->profiles()) {
                    continue;
                }
                $this->transaction->run(function () use ($user, $now): void {
                    $user->expireRegistration();

                    foreach ($this->links->openFor($user->id) as $link) {
                        $link->revoke($now);
                        $this->links->save($link);
                    }
                    $this->changes->save($user);
                });
                $this->securityLogger->info(
                    'Staff access changed.',
                    [
                        'event'   => 'user_trashed',
                        'result'  => 'success',
                        'actorId' => 'system',
                        'userId'  => $id,
                    ]
                );
            } finally {
                $lock->release();
            }
        }
    }
}
