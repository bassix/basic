<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ConfirmedMailbox;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Identity\Application\Area\ErasesOnReplay;
use App\Core\Shared\Application\AdminListWindow;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/**
 * What staff, the daily task and the erasure do with registrations (plan 31, 6.3 and 8.1; R-31-96, R-31-97, R-31-99).
 *
 * Every change raises the generation, which is also the `version` staff send, and leaves no link: a restored
 * registration waits for its holder to register again. A pending registration is deleted from the trash only, one that
 * ended or lies in the trash directly. The erasure ledger comes before the deletion. The security log names the event,
 * the actor and the id, never an address or a name.
 */
final readonly class ManageRegistrations implements ErasesOnReplay
{
    public const int SEARCH_MAX = 200;

    public const array VIEWS = ['', 'pending', 'expired', 'trash'];

    public const array SORTS = ['created', self::ADDRESS];

    /** The name of the address in a violation, in the sort order and in the store. */
    public const string ADDRESS = ConfirmedMailbox::ADDRESS;

    public function __construct(
        private Registrations $registrations,
        private CustomerAccounts $accounts,
        private RegistrationLocks $locks,
        private AreaErasures $erasures,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /** @param array<array-key, mixed> $query */
    public function page(array $query): RegistrationPage
    {
        $window = AdminListWindow::read($query + ['page' => '1'], 25) ?? throw new \LogicException('The list always has a page.');
        $search = $this->filter($query, 'q', '');
        $view = $this->filter($query, 'status', '');
        $sort = $this->filter($query, 'sort', 'created');
        $direction = $this->filter($query, 'direction', 'desc');

        if (mb_strlen($search) > self::SEARCH_MAX || !\in_array($view, self::VIEWS, true) || !\in_array($sort, self::SORTS, true) || !\in_array($direction, ['asc', 'desc'], true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'filter', 'code' => 'invalid']]);
        }
        $result = $this->registrations->page($window, $search, $view, $sort, $direction);
        $total = $result['counts']['' === $view ? 'all' : $view];

        return new RegistrationPage($result['items'], $total, $window->page, $window->pages($total), $window->size, $result['counts']);
    }

    public function trash(string $actor, string $id, int $version): Registration
    {
        return $this->changed('customer_registration_trashed', $actor, $id, $version, static fn (Registration $current): Registration => RegistrationStatus::Trash === $current->status ? throw new Rejected(Rejection::StateConflict) : $current->trashed());
    }

    public function restore(string $actor, string $id, int $version): Registration
    {
        return $this->changed('customer_registration_restored', $actor, $id, $version, function (Registration $current): Registration {
            if (RegistrationStatus::Trash !== $current->status) {
                throw new Rejected(Rejection::StateConflict);
            }

            // R-31-97: one pending registration per address, and none beside an account.
            if (null !== $this->accounts->standingOf($current->email)?->account) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => self::ADDRESS, 'code' => 'has_account']]);
            }

            if (array_any($this->registrations->ofAddress($current->email), static fn (Registration $other): bool => RegistrationStatus::Pending === $other->status)) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => self::ADDRESS, 'code' => 'pending']]);
            }

            return $current->restored($this->clock->now());
        });
    }

    /** @throws UnknownRegistration */
    public function delete(string $actor, string $id, int $version): void
    {
        $this->logged('customer_registration_deleted', $actor, $id, fn (): bool => $this->locked($id, function (Registration $current) use ($version): bool {
            $this->requireVersion($current, $version);

            if (RegistrationStatus::Pending === $current->status) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->forget($current, true);

            return true;
        }));
    }

    /**
     * "Delete module data" of the customer area, whatever the state. One that is gone was confirmed or deleted in the
     * meantime, and both noted its id: nothing is left to do.
     *
     * @throws Rejected 503 when the ledger cannot be written; the registration stays
     */
    public function eraseRetained(string $id): void
    {
        try {
            $this->locked($id, function (Registration $current): bool {
                $this->forget($current, true);

                return true;
            });
        } catch (UnknownRegistration) {
            return;
        }
        $this->securityLogger->info('Customer registration deleted with the module data.', ['event' => 'customer_registration_deleted', 'result' => 'success', 'actorId' => 'module_data', 'registrationId' => $id]);
    }

    /** The id stands in the ledger already, so nothing is written there again. The state does not matter. */
    public function eraseReplayed(string $id): bool
    {
        try {
            $this->locked($id, function (Registration $current): bool {
                $this->forget($current, false);

                return true;
            });
        } catch (UnknownRegistration) {
            return false;
        }
        $this->securityLogger->info('Customer registration erasure replayed.', ['event' => 'customer_registration_deleted', 'result' => 'success', 'actorId' => 'restore', 'registrationId' => $id]);

        return true;
    }

    /**
     * Pending registrations whose days are over end here (section 8.1): the holder may register again. Nothing is
     * deleted. One whose link still works is left alone until the end that its mail prints; the holder can have asked
     * for it on the last day.
     */
    public function expireOverdue(): int
    {
        $ended = 0;

        foreach ($this->registrations->pendingSince(Registration::endedBefore($this->clock->now())) as $id) {
            try {
                $ended += $this->locked($id, function (Registration $current): int {
                    // Read again under the locks: the holder may have asked again, or staff trashed it.
                    $now = $this->clock->now();

                    if (RegistrationStatus::Pending !== $current->status || $current->isWaiting($now) || $current->hasLiveLink($now)) {
                        return 0;
                    }
                    $this->write($current->expired(), $current);

                    return 1;
                });
            } catch (UnknownRegistration) {
                continue;
            }
            $this->securityLogger->info('Customer registration ended.', ['event' => 'customer_registration_expired', 'result' => 'success', 'actorId' => 'system', 'registrationId' => $id]);
        }

        return $ended;
    }

    /** @param \Closure(Registration): Registration $change */
    private function changed(string $event, string $actor, string $id, int $version, \Closure $change): Registration
    {
        return $this->logged($event, $actor, $id, fn (): Registration => $this->locked($id, function (Registration $current) use ($version, $change): Registration {
            $this->requireVersion($current, $version);
            $next = $change($current);
            $this->write($next, $current);

            return $next;
        }));
    }

    /** R-31-99: the ledger entry comes first, and a failed append deletes nothing. */
    private function forget(Registration $registration, bool $record): void
    {
        $this->settled(fn () => $this->transaction->runWriting(function () use ($registration, $record): void {
            if ($record) {
                $this->erasures->record($registration->id);
            }
            $this->registrations->remove($registration);
            $this->erasures->forgetMails($registration->id, $registration->email);
        }), $registration->id);
    }

    private function write(Registration $next, Registration $before): void
    {
        $this->settled(fn () => $this->transaction->runWriting(function () use ($next, $before): void {
            $this->registrations->store($next, $before);
        }), $before->id);
    }

    /** @param \Closure(): void $write */
    private function settled(\Closure $write, string $id): void
    {
        try {
            $write();
        } catch (RegistrationMoved $moved) {
            throw new Rejected(Rejection::VersionConflict, previous: $moved, members: ['currentVersion' => $this->registrations->find($id)?->generation]);
        }
    }

    private function requireVersion(Registration $registration, int $version): void
    {
        if ($registration->generation !== $version) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $registration->generation]);
        }
    }

    /**
     * The address of a registration never changes, so it may be read before the lock it names.
     *
     * @template T
     *
     * @param \Closure(Registration): T $work
     *
     * @return T
     */
    private function locked(string $id, \Closure $work): mixed
    {
        $email = $this->registrations->find($id)->email ?? throw new UnknownRegistration();

        return $this->locks->address($email, fn (): mixed => $this->locks->registration($id, fn (): mixed => $work($this->registrations->find($id) ?? throw new UnknownRegistration())));
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    private function logged(string $event, string $actor, string $id, \Closure $work): mixed
    {
        $context = ['event' => $event, 'actorId' => $actor, 'registrationId' => $id];

        try {
            $result = $work();
        } catch (Rejected $refusal) {
            $this->securityLogger->info('Customer registration change refused.', $context + ['result' => 'failure', 'reason' => $refusal->reason->value]);

            throw $refusal;
        }
        $this->securityLogger->info('Customer registration changed.', $context + ['result' => 'success']);

        return $result;
    }

    /** @param array<array-key, mixed> $query */
    private function filter(array $query, string $key, string $default): string
    {
        $value = $query[$key] ?? $default;

        return \is_string($value) ? $value : throw new Rejected(Rejection::Validation, violations: [['field' => $key, 'code' => 'invalid']]);
    }
}
