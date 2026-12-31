<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\StaffAccessRevoked;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * An admin manages profiles, reversible deactivation and Trash (R-32-34, R-32-31 step 9). Access changes raise the security version, so
 * every session and every open link of the account ends at its next use (R-32-30). Own Customer addition returns
 * the changed account so the caller can rotate only its current session. A `pending` account's open
 * invitation is thereby `invalidated` and can be renewed; a deactivation also revokes it. Neither may leave the site
 * without an `active` admin (R-32-35): the check runs under the global lock `users-admin-invariant`, taken before the
 * account lock `user-<id>`, against the committed rows; `pending` admins do not count.
 *
 * Deletion (#592) takes the invariant, current address, then account lock, and removes the account with its links in one
 * transaction; the next request of every session finds no account and ends. Neither oneself nor the last
 * `active` admin can be deleted. Legal revisions keep the author id as a plain string (no foreign key), so they outlive
 * the account. The audit entry is the security record: actor id, account id, no address and no name.
 */
final readonly class StaffAccess
{
    public const string INVARIANT_LOCK = 'users-admin-invariant';

    public function __construct(
        private \App\Core\Shared\Application\CustomerIdentityClaims $directory,
        private \App\Core\Shared\Application\AntiSpam\ClientKey $keys,
        private Users $users,
        private Invitations $invitations,
        private PasswordResetRequests $resets,
        private Transaction $transaction,
        private Clock $clock,
        private LockFactory $locks,
        private LoggerInterface $securityLogger,
        private EventDispatcherInterface $events,
        private PermissionCatalog $permissions,
        private SaveAccessChange $accessChanges,
        private CustomerWriteGuard $customerGuard,
        private MailAdmission $admission,
        private AccountNotices $notices,
        private EraseAccount $erasure,
        private \App\Core\Shared\Application\ModuleGate $modules,
        private AccountErasureLock $erasureLock,
        private AccountRecordSet $records,
    ) {
    }

    /**
     * A profile that the request leaves out is taken away. For the profile Customer that erases what every provider
     * keeps of the customer, the address book for one, so it never follows from a missing name alone: the request
     * says `removeCustomerAccess: true`, or it is refused and nothing changes. While the module Customers is off it is
     * always refused, because nobody can see then what would be lost.
     *
     * @param array<array-key, mixed> $input `profiles`, at least one known profile, and optionally `removeCustomerAccess: true`
     *
     * @throws UnknownAccount|Rejected 422 `invalid_request`/`validation`, 409 `last_admin`, `customer_access_removal`, `customers_module_off`
     */
    public function changeProfiles(string $actorId, string $userId, array $input, ?int $actorVersion = null, ?string $actorDevice = null): AccessChange
    {
        $profiles = $this->profiles($input);
        $removal = \array_key_exists('removeCustomerAccess', $input) ? $input['removeCustomerAccess'] : false;

        if (!\is_bool($removal)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'removeCustomerAccess', 'code' => 'invalid']]);
        }

        $email = in_array(Profile::Customer, $profiles, true) ? $this->users->byId($userId)?->email()->value : null;
        $claim = null === $email ? null : $this->locks->createLock('customer-email-' . $this->keys->emailKey($email));
        $claim?->acquire(true);

        try {
            return $this->change($actorId, $userId, 'profiles_changed', function (User $user) use ($profiles, $removal, $actorId, $actorVersion, $email): bool {
                $this->requireLive($user);
                $addsCustomer = in_array(Profile::Customer, $profiles, true) && !in_array(Profile::Customer, $user->profiles(), true);

                if ($addsCustomer && !$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'profiles', 'code' => 'invalid']]);
                }

                if ($actorId === $user->id) {
                    if (null !== $actorVersion && $actorVersion !== $user->securityVersion()) {
                        throw new Rejected(Rejection::OwnAccount);
                    }
                    $expected = [...$user->profiles(), Profile::Customer];
                    $onlyAddsCustomer = !in_array(Profile::Customer, $user->profiles(), true)
                        && count($profiles) === count($expected)
                        && array_all($expected, static fn (Profile $profile): bool => in_array($profile, $profiles, true));

                    if (!$onlyAddsCustomer) {
                        throw new Rejected(Rejection::OwnAccount);
                    }
                }

                if (UserStatus::Deactivated === $user->status()) {
                    throw new Rejected(Rejection::Validation, violations: [['field' => 'status', 'code' => 'deactivated']]);
                }
                $this->keepAnAdmin($user, !\in_array(Profile::Admin, $profiles, true));

                // Last, so the question about the customer data is asked only for a change that would go through.
                if (in_array(Profile::Customer, $user->profiles(), true) && !in_array(Profile::Customer, $profiles, true)) {
                    if (!$this->modules->isActive(ModuleRegistry::CUSTOMERS)) {
                        throw new Rejected(Rejection::CustomersModuleOff);
                    }

                    if (!$removal) {
                        throw new Rejected(Rejection::CustomerAccessRemoval);
                    }
                }

                if ($addsCustomer && ($user->email()->value !== $email || $this->directory->claimed($email))) {
                    throw new Rejected(Rejection::StateConflict);
                }

                return $user->assign($profiles);
            }, allowOwnCustomer: true, actorDevice: $actorDevice);
        } finally {
            $claim?->release();
        }
    }

    /** @throws UnknownAccount|Rejected 409 `last_admin`; a deactivated account stays as it is */
    public function deactivate(string $actorId, string $userId, ?CustomerWrite $customer = null): void
    {
        $this->change($actorId, $userId, 'user_deactivated', function (User $user): bool {
            $this->requireLive($user);
            $this->keepAnAdmin($user, true);

            return $user->deactivate();
        }, $customer);
    }

    public function endSessions(string $actorId, string $userId): void
    {
        $this->change($actorId, $userId, 'sessions_revoked', static function (User $user): bool {
            if (UserStatus::Active !== $user->status()) {
                throw new Rejected(Rejection::StateConflict);
            }

            return $user->endSessions();
        });
    }

    public function reactivate(string $actorId, string $userId, bool $notify = false, ?CustomerWrite $customer = null): void
    {
        $this->change($actorId, $userId, 'user_reactivated', static function (User $user): bool {

            if (UserStatus::Deactivated !== $user->status()) {
                throw new Rejected(Rejection::StateConflict);
            }

            return $user->reactivate();
        }, $customer, $notify);
    }

    public function trash(string $actorId, string $userId, ?CustomerWrite $customer = null): void
    {
        $this->change($actorId, $userId, 'user_trashed', function (User $user): bool {
            $this->requireLive($user);

            $this->keepAnAdmin($user, true);

            return $user->trash();
        }, $customer);
    }

    public function restore(string $actorId, string $userId, ?CustomerWrite $customer = null): void
    {
        $this->change($actorId, $userId, 'user_restored', function (User $user): bool {
            if (UserStatus::Trash !== $user->status()) {
                throw new Rejected(Rejection::StateConflict);
            }

            return $user->restore($this->clock->now());
        }, $customer);
    }

    /**
     * Deletes an account in the trash for good.
     *
     * @throws UnknownAccount|Rejected 409 `own_account` for the actor's own account, 409 `last_admin`
     */
    public function delete(string $actorId, string $userId, ?CustomerWrite $customer = null): void
    {
        $invariant = $this->locks->createLock(self::INVARIANT_LOCK);
        $invariant->acquire(true);

        try {
            $this->erasureLock->within($userId, function (?User $user) use ($actorId, $customer): void {
                $user ??= throw new UnknownAccount();
                $this->guardCustomer($actorId, $user, $customer);

                if (!$customer instanceof CustomerWrite && !$this->hasStaff($user)) {
                    throw new UnknownAccount();
                }

                $this->requireOther($actorId, $user);
                $this->keepAnAdmin($user, true);

                if (UserStatus::Trash !== $user->status()) {
                    throw new Rejected(Rejection::StateConflict);
                }
                $this->eraseAccount($user);
            });
        } catch (Rejected $refusal) {
            $this->securityLogger->info('Staff account deletion refused.', [
                'event'   => 'user_deleted', 'result' => 'failure', 'reason' => $refusal->reason->value,
                'actorId' => $actorId, 'userId' => $userId,
            ]);

            throw $refusal;
        } finally {
            $invariant->release();
        }
        $this->securityLogger->info('Staff account deleted.', [
            'event' => 'user_deleted', 'result' => 'success', 'actorId' => $actorId, 'userId' => $userId,
        ]);
    }

    /** @param array<array-key, mixed> $input */
    public function editCustomer(string $actorId, string $userId, array $input, CustomerWrite $write): void
    {
        $name = $input['displayName'] ?? null;
        $locale = $input['locale'] ?? null;

        try {
            if (!is_string($name) && null !== $name) {
                throw new \InvalidArgumentException();
            }
            $name = User::displayNameFrom($name);
        } catch (\InvalidArgumentException) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'displayName', 'code' => 'invalid']]);
        }

        if (!is_string($locale) || !in_array($locale, User::LOCALES, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'locale', 'code' => 'invalid']]);
        }
        $this->change($actorId, $userId, 'customer_updated', function (User $user) use ($name, $locale): bool {
            $this->requireLive($user);
            $user->rename($name);
            $user->speak($locale);

            return true;
        }, $write);
    }

    /** Module deletion owns the customer profile only. Never erase a staff identity. */
    public function eraseCustomerData(string $id): void
    {
        $invariant = $this->locks->createLock(self::INVARIANT_LOCK);
        $invariant->acquire(true);

        try {
            $this->erasureLock->within($id, function (?User $user): void {
                if (!$user instanceof User || !\in_array(Profile::Customer, $user->profiles(), true)) {
                    return;
                }

                if ($this->hasStaff($user)) {
                    $this->transaction->runWriting(function () use ($user): void {
                        $user->removeCustomerProfile();
                        $this->records->erase($user->id);
                        $this->accessChanges->save($user);
                    });

                    return;
                }
                $this->eraseAccount($user);
            });
        } finally {
            $invariant->release();
        }
    }

    private function eraseAccount(User $user): void
    {
        $this->transaction->runWriting(function () use ($user): void {
            $address = $user->email()->value;
            $this->records->erase($user->id);
            $this->erasure->record($user->id, staff: !\in_array(Profile::Customer, $user->profiles(), true));
            $this->invitations->deleteFor($user->id);
            $this->resets->deleteFor($user->id);
            $this->events->dispatch(new StaffAccessRevoked($user->id, erased: true));
            $this->accessChanges->remove($user);
            // The mails last: the account has an address, and a link can hold one that was never confirmed.
            $this->erasure->forget($user->id, $address);
        });
    }

    private function requireOther(string $actorId, User $user): void
    {
        if ($actorId === $user->id) {
            throw new Rejected(Rejection::OwnAccount);
        }
    }

    private function requireLive(User $user): void
    {
        if (UserStatus::Trash === $user->status()) {
            throw new Rejected(Rejection::StateConflict);
        }
    }

    /**
     * Checks and changes the account read under both locks, then stores it in one transaction with the revocation of its
     * open invitations; a refusal leaves everything as it was.
     *
     * @param callable(User): bool $work changes the account and says whether anything changed
     */
    private function change(
        string $actorId,
        string $userId,
        string $event,
        callable $work,
        ?CustomerWrite $customer = null,
        bool $notify = false,
        bool $allowOwnCustomer = false,
        ?string $actorDevice = null,
    ): AccessChange {
        $invariant = $this->locks->createLock(self::INVARIANT_LOCK);
        $invariant->acquire(true);
        $account = $this->locks->createLock(AcceptInvitation::lockKey($userId));

        try {
            $account->acquire(true);
            $user = $this->users->byId($userId) ?? throw new UnknownAccount();
            $this->guardCustomer($actorId, $user, $customer);

            if (!$customer instanceof CustomerWrite && !$this->hasStaff($user) && 'profiles_changed' !== $event) {
                throw new UnknownAccount();
            }

            if (!$allowOwnCustomer) {
                $this->requireOther($actorId, $user);
            }
            $hadStaff = $this->hasStaff($user);
            $from = $user->securityVersion();

            if (!$work($user)) {
                // Nothing was written, so nothing ended: the session goes on as it was.
                return new AccessChange(Account::of($user, $this->permissions), true);
            }
            // Only a person who changes the own account keeps a device, and only the one of the session that asked.
            $keep = $actorId === $user->id ? $actorDevice : null;
            $kept = false;
            $occasion = 'profiles_changed' === $event && !$hadStaff && $this->hasStaff($user)
                ? 'staff-access-granted' : ('user_reactivated' === $event && $notify ? StaffReactivationMailGuard::MAIL : null);
            $save = function () use ($user, $occasion, $event, $keep, $from, &$kept): void {
                if ('profiles_changed' === $event && !in_array(Profile::Customer, $user->profiles(), true)) {
                    $this->records->erase($user->id);
                }

                if ('customer_updated' === $event) {
                    $this->users->save($user);
                    $kept = true;
                } else {
                    $kept = $this->accessChanges->saveKeeping($user, $keep, $from);
                }

                if (is_string($occasion)) {
                    $this->notices->send($user, $occasion);
                }

                if (\in_array($user->status(), [UserStatus::Deactivated, UserStatus::Trash], true) || !\in_array('contact.status', $this->permissions->actionsFor(...$user->profiles()), true)) {
                    $this->events->dispatch(new StaffAccessRevoked($user->id, erased: false));
                }

                if (\in_array($user->status(), [UserStatus::Deactivated, UserStatus::Trash], true)) {
                    $this->resets->deleteFor($user->id);

                    foreach ($this->invitations->openFor($user->id) as $invitation) {
                        $invitation->revoke($this->clock->now());
                        $this->invitations->save($invitation);
                    }
                }

            };

            if (is_string($occasion)) {
                $this->admission->within($save);
            } else {
                $this->transaction->run($save);
            }
        } catch (Rejected $refusal) {
            $this->securityLogger->info('Staff access change refused.', ['event' => $event, 'result' => 'failure', 'reason' => $refusal->reason->value, 'actorId' => $actorId, 'userId' => $userId]);

            throw $refusal;
        } finally {
            $account->release();
            $invariant->release();
        }
        $this->securityLogger->info('Staff access changed.', ['event' => $event, 'result' => 'success', 'actorId' => $actorId, 'userId' => $userId] + (\in_array($event, ['user_restored', 'user_reactivated'], true) ? ['status' => $user->status()->value] : []));

        return new AccessChange(Account::of($user, $this->permissions), $kept);
    }

    /** Refuses a change that takes the admin role from the last `active` admin, read from the committed rows. */
    private function keepAnAdmin(User $user, bool $losesAdmin): void
    {
        if ($losesAdmin && $user->isActiveAdmin() && [] === array_diff($this->users->activeAdmins(), [$user->id])) {
            throw new Rejected(Rejection::LastAdmin);
        }
    }

    /**
     * @param array<array-key, mixed> $input
     *
     * @return non-empty-list<Profile>
     */
    private function profiles(array $input): array
    {
        if ([] !== array_diff(array_keys($input), ['profiles', 'removeCustomerAccess'])) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $names = $input['profiles'] ?? null;
        $profiles = \is_array($names) && array_is_list($names) ? array_map(static fn (mixed $name): ?Profile => \is_string($name) ? Profile::tryFrom($name) : null, $names) : [null];

        if ([] === $profiles || \in_array(null, $profiles, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'profiles', 'code' => [] === (array) $names ? 'required' : 'invalid']]);
        }

        return array_values($profiles);
    }

    private function hasStaff(User $user): bool
    {
        return array_any($user->profiles(), static fn (Profile $profile): bool => Profile::Customer !== $profile);
    }

    private function guardCustomer(string $actorId, User $user, ?CustomerWrite $customer): void
    {
        if ($customer instanceof CustomerWrite) {
            $this->customerGuard->check($actorId, $user, $customer);
        }
    }
}
