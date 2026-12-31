<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Application\Area\ErasesOnReplay;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\Recovery\JournalReplay;
use App\Core\Shared\Application\StaffAccessRevoked;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\AutowireLocator;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;
use Symfony\Contracts\Service\ServiceCollectionInterface;

/** A deliberate erasure overrides a backup's account status, including a formerly active account, in every area. */
final readonly class ReplayAccountErasures implements JournalReplay
{
    public function __construct(
        private AccountErasureLedger $ledger,
        private AccountRecordSet $records,
        private IsolatedTransaction $isolated,
        private Users $users,
        private Invitations $links,
        private PasswordResetRequests $resets,
        private SaveAccessChange $changes,
        private EventDispatcherInterface $events,
        private ForgetMailRecords $mails,
        private Transaction $transaction,
        private AccountErasureLock $erasureLock,
        private LoggerInterface $securityLogger,
        private AccountSessions $sessions,
        private ResetMailErasures $resetMails,
        /** @var ServiceCollectionInterface<ErasesOnReplay> */
        #[AutowireLocator('app.erases_on_replay')]
        private ServiceCollectionInterface $areas,
        /** @var ServiceCollectionInterface<MailLeftovers> */
        #[AutowireLocator('app.mail_leftovers')]
        private ServiceCollectionInterface $leftovers,
    ) {
    }

    /**
     * Every id stands alone, and within it the accounts, every area and every provider: a failure stops nobody else (#2811).
     *
     * @return int how many ids brought somebody back who is erased again, in any area
     *
     * @throws \RuntimeException when something stays: everything else is erased, and a repeated replay asks again
     */
    public function __invoke(string $path): int
    {
        // Validate the entire file before deleting the first row; malformed recovery input fails closed.
        $ids = $this->ledger->idsFrom($path);
        $removed = 0;
        $failed = null === $this->eraseIn($this->leftBehind(), null) ? 1 : 0;

        foreach ($ids as $id) {
            $found = $this->eraseIn($this->parts(), $id);
            $removed += true === $found ? 1 : 0;
            $failed += null === $found ? 1 : 0;

            if (false === $found) {
                // Erased before the backup was made, or by an earlier replay.
                $this->securityLogger->info('Account erasure replayed, nobody has this id.', [
                    'event' => 'user_deleted', 'result' => 'not_found', 'actorId' => 'restore', 'userId' => $id,
                ]);
            }
        }

        if ($failed > 0) {
            throw new \RuntimeException('Records of erased accounts are left; the security log names the accounts.');
        }

        return $removed;
    }

    public function validate(string $path): void
    {
        $this->ledger->idsFrom($path);
    }

    /**
     * Mails about persons who were gone already: a backup or a record file can bring back what an older version left (#2827).
     *
     * @return array<string, \Closure(string): bool>
     */
    private function leftBehind(): array
    {
        $parts = [self::class => function (): bool {
            $this->resetMails->eraseOrphans();

            return false;
        }];

        foreach (array_keys($this->leftovers->getProvidedServices()) as $name) {
            $parts[$name] = function () use ($name): bool {
                $this->leftovers->get($name)();

                return false;
            };
        }

        return $parts;
    }

    /**
     * R-31-60, R-31-99: one ledger for every area. The ids are distinct UUIDs, so at most one of them knows an id. An area is
     * created only when its turn comes, so one that cannot be created stops nobody either.
     *
     * @return array<string, \Closure(string): bool>
     */
    private function parts(): array
    {
        $parts = [self::class => $this->eraseAccount(...)];

        foreach (array_keys($this->areas->getProvidedServices()) as $area) {
            $parts[$area] = fn (string $id): bool => $this->areas->get($area)->eraseReplayed($id);
        }

        return $parts;
    }

    /**
     * @param array<string, \Closure(string): bool> $parts
     *
     * @return ?bool whether somebody had the id; null when a part has failed
     */
    private function eraseIn(array $parts, ?string $id): ?bool
    {
        $found = false;
        $failures = [];

        foreach ($parts as $part => $erase) {
            $failure = $this->isolated->contain(static function () use ($erase, $id, &$found): void {
                $found = $erase((string) $id) || $found;
            });

            if ($failure instanceof \Throwable) {
                $failures[$part] = $failure;
            }
        }

        foreach ($failures as $part => $failure) {
            // Written after every part, as the last word on this id: something is left, so its erasure is not done.
            $this->securityLogger->error('Account erasure replayed, records are left.', [
                'event' => 'user_deleted', 'result' => 'failure', 'actorId' => 'restore', 'userId' => $id, 'error' => $failure::class,
            ] + (self::class === $part ? [] : ['provider' => $part]));
        }

        return [] === $failures ? $found : null;
    }

    /**
     * The staff accounts, and the customers of today beside them.
     *
     * @throws \RuntimeException when records of a provider stay; the account is erased all the same
     */
    private function eraseAccount(string $id): bool
    {
        $found = false;
        $this->erasureLock->within($id, function () use ($id, &$found): void {
            // Before the account, whose row they may point at, and without it: SQLite enforces no foreign key here, so
            // the records of an account that is gone can still be there (#2811).
            $failures = $this->records->eraseEach($id, $this->isolated);

            foreach ($failures as $provider => $failure) {
                $this->securityLogger->error('Account records not erased by the replay.', [
                    'event' => 'user_deleted', 'result' => 'failure', 'actorId' => 'restore', 'userId' => $id, 'provider' => $provider, 'error' => $failure::class,
                ]);
            }
            // Read only now: after a provider everything that was read before is detached.
            $user = $this->users->byId($id);
            $this->transaction->runWriting(function () use ($id, $user): void {
                $address = $user?->email()->value;
                $this->links->deleteFor($id);
                $this->sessions->removeFor($id);
                $this->resets->deleteFor($id);
                $this->events->dispatch(new StaffAccessRevoked($id, erased: true));

                if ($user instanceof User) {
                    $this->changes->remove($user);
                }
                // The mails last, as in the deletion itself: the account has an address, and a link can hold one that was never confirmed.
                $this->mails->forgetAccount($id);
                $this->resetMails->forgetFor($id);
                $this->mails->forgetAddressesWithoutReason(null === $address ? [] : [$address]);
            });
            $found = $user instanceof User;

            if ([] !== $failures) {
                throw new \RuntimeException('Records of the account are left.');
            }

            if ($found) {
                $this->securityLogger->info('Account erasure replayed.', [
                    'event' => 'user_deleted', 'result' => 'success', 'actorId' => 'restore', 'userId' => $id,
                ]);
            }
        });

        return $found;
    }
}
