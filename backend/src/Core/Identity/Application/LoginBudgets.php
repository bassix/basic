<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\InvalidEmailAddress;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/**
 * Sign-in limits (R-95-12, R-32-10, numbers in `app.login.budgets`), checked after the form token and before the
 * password: attempts per client (`client`) and per account and client (`account_client`), failures of the account from
 * any client with the backoff ladder (`account`) and failures of all accounts together (`global`). Each check reserves a
 * unit under the key's lock, so parallel requests cannot overrun a budget; `settle()` keeps the account and global units
 * as failures or gives them back after a success, which resets nothing else. Keys are HMAC hashes of the normalized
 * address and client, counted whether or not the account exists (R-95-15). Every store or lock failure closes the door:
 * 503 `store_unavailable`, before any password check (fail closed).
 */
final readonly class LoginBudgets
{
    /** @param array{client: array{limit: int, interval: int}, account_client: array{limit: int, interval: int}, account: array{limit: int, interval: int}, global: array{limit: int, interval: int}} $budgets */
    public function __construct(
        private StorageInterface $storage,
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private array $budgets,
        private string $namespace = 'login',
        private string $area = 'staff',
    ) {
    }

    /**
     * @return int the time of the reservation, which `settle()` needs
     *
     * @throws Rejected 429 `rate_limited` with the wait in seconds, or 503 `store_unavailable`
     */
    public function admit(string $email, string $client): int
    {
        $now = $this->now();
        $account = $this->accountKey($email);
        $clientKey = $this->keys->hash($client);
        $keys = ['client' => $clientKey, 'account_client' => $account . '.' . $clientKey, 'account' => $account, 'global' => 'all'];

        $refusal = $this->guarded(function () use ($keys, $now): ?array {
            foreach ($keys as $budget => $key) {
                ['limit' => $limit, 'interval' => $interval] = $this->budgets[$budget];
                $wait = $this->update($budget, $key, fn (BudgetWindow $window): int => $window->reserve($now, $limit, $interval, 'account' === $budget));

                if ($wait > 0) {
                    if ('global' === $budget) {
                        $this->update('account', $keys['account'], fn (BudgetWindow $window): int => $this->settled($window, false, $now));
                    }

                    return [$budget, $key, $wait];
                }
            }

            return null;
        });

        if (null !== $refusal) {
            [$budget, $key, $wait] = $refusal;
            // The customer area shares the windows of `account_login` until #2515 and names its own refusals.
            $this->securityLogger->warning(ucfirst($this->area) . ' sign-in budget exceeded.', [
                'event'  => ('staff' === $this->area ? $this->namespace : $this->area . '_login') . '_budget_exceeded',
                'result' => 'failure',
                'budget' => $budget,
                'key'    => $key,
            ]);

            throw new Rejected(Rejection::RateLimited, $wait);
        }

        return $now;
    }

    /** @throws Rejected 503 `store_unavailable` when the outcome cannot be recorded */
    public function settle(string $email, bool $failed, int $reservedAt): void
    {
        $keys = ['account' => $this->accountKey($email), 'global' => 'all'];

        $this->guarded(function () use ($keys, $failed, $reservedAt): null {
            foreach ($keys as $budget => $key) {
                $this->update($budget, $key, fn (BudgetWindow $window): int => $this->settled($window, $failed, $reservedAt));
            }

            return null;
        });
    }

    private function settled(BudgetWindow $window, bool $failed, int $reservedAt): int
    {
        $window->settle($this->now(), $failed, $reservedAt);

        return 0;
    }

    /**
     * Read, change and save one budget under its lock.
     *
     * @param \Closure(BudgetWindow): int $change
     */
    private function update(string $budget, string $key, \Closure $change): int
    {
        $id = $this->namespace . '_' . $budget . '-' . $key;
        $lock = $this->locks->createLock($id);
        $lock->acquire(true);

        try {
            $state = $this->storage->fetch($id);
            $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
            $result = $change($window);
            $this->storage->save($window);

            return $result;
        } finally {
            $lock->release();
        }
    }

    /**
     * @template T
     *
     * @param \Closure(): T $limits
     *
     * @return T
     */
    private function guarded(\Closure $limits): mixed
    {
        try {
            return $limits();
        } catch (\Throwable) {
            // The exception text may carry a DSN: it is neither logged nor answered.
            $this->securityLogger->error('Sign-in limiter store unavailable, the sign-in is refused.', ['event' => $this->namespace, 'result' => 'store_unavailable']);

            throw new Rejected(Rejection::StoreUnavailable);
        }
    }

    /** The address as the account table normalizes it; input that is no address is still counted, lowercase. */
    private function accountKey(string $email): string
    {
        try {
            return $this->keys->emailKey(EmailAddress::fromString($email)->value);
        } catch (InvalidEmailAddress) {
            return $this->keys->emailKey($email);
        }
    }

    private function now(): int
    {
        return $this->clock->now()->getTimestamp();
    }
}
