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
 * "Forgot password" limits (R-95-12, R-95-19, numbers in `app.password.forgot_budgets`): requests per client and per
 * address, counted the same whether an account exists or not (R-95-15), each reserved under its key's lock before the
 * account is looked up. The `notice` window counts the admitted requests of the address; once it is used up, the
 * request is one more than the free ones and the caller sends the notice to `systemRecipients`. Keys are HMAC hashes. A
 * store or lock failure refuses with 503 `store_unavailable` (fail closed).
 */
final readonly class ForgotBudgets
{
    /** @param array{client: array{limit: int, interval: int}, email: array{limit: int, interval: int}, notice: array{limit: int, interval: int}} $budgets */
    public function __construct(
        private StorageInterface $storage,
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private array $budgets,
    ) {
    }

    /**
     * @return int|null the start of the address's notice window when this request exceeds its free requests (the notice
     *                  is due, once per window), otherwise null
     *
     * @throws Rejected 429 `rate_limited` with the wait in seconds, or 503 `store_unavailable`
     */
    public function admit(string $email, string $client, string $entry = 'admin'): ?int
    {
        $now = $this->clock->now()->getTimestamp();
        $account = $this->emailKey($email);

        try {
            foreach (['client' => $this->keys->hash($client), 'email' => $account] as $budget => $key) {
                $wait = $this->reserve($budget, $key, $now, $entry);

                if ($wait > 0) {
                    $this->securityLogger->warning('Password forgot budget exceeded.', ['event' => 'password_forgot_budget_exceeded', 'result' => 'failure', 'budget' => $budget, 'key' => $key]);

                    throw new Rejected(Rejection::RateLimited, $wait);
                }
            }
            $over = $this->reserve('notice', $account, $now, $entry);
        } catch (Rejected $rejected) {
            throw $rejected;
        } catch (\Throwable) {
            // The exception text may carry a DSN: it is neither logged nor answered.
            $this->securityLogger->error('Password forgot limiter store unavailable, the request is refused.', ['event' => 'password_forgot', 'result' => 'store_unavailable']);

            throw new Rejected(Rejection::StoreUnavailable);
        }

        // A refused reservation answers the wait until its window ends, which fixes the window's start.
        return $over > 0 ? $now + $over - $this->budgets['notice']['interval'] : null;
    }

    private function reserve(string $budget, string $key, int $now, string $entry): int
    {
        ['limit' => $limit, 'interval' => $interval] = $this->budgets[$budget];
        $id = ('account' === $entry ? 'account_forgot_' : 'forgot_') . $budget . '-' . $key;
        $lock = $this->locks->createLock($id);
        $lock->acquire(true);

        try {
            $state = $this->storage->fetch($id);
            $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
            $wait = $window->reserve($now, $limit, $interval);
            $this->storage->save($window);

            return $wait;
        } finally {
            $lock->release();
        }
    }

    /** The address as the account table normalizes it; input that is no address is still counted, lowercase. */
    private function emailKey(string $email): string
    {
        try {
            return $this->keys->emailKey(EmailAddress::fromString($email)->value);
        } catch (InvalidEmailAddress) {
            return $this->keys->emailKey($email);
        }
    }
}
