<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/**
 * Redemption attempts of one-time links per client (R-95-35: invitations 10 an hour per IP; numbers in
 * `app.link.redemption_budgets` per purpose). Every attempt takes a unit under the key's lock before any token or
 * password is looked at, so guessing cannot outrun the budget; the key is the HMAC hash of the client. The read-only link
 * checks use a second instance with their own, larger numbers and scope (`link_check`), so opening or reloading a link page
 * never spends the redemption budget. A store or lock failure refuses with 503 `store_unavailable` (fail closed).
 */
final readonly class LinkRedemptionBudget
{
    /** @param array<string, array{limit: int, interval: int}> $budgets keyed by the purpose */
    public function __construct(
        private StorageInterface $storage,
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private array $budgets,
        private string $scope = 'link',
    ) {
    }

    /** @throws Rejected 429 `rate_limited` with the wait in seconds, or 503 `store_unavailable` */
    public function admit(LinkPurpose $purpose, string $client, string $entry = 'admin'): void
    {
        ['limit' => $limit, 'interval' => $interval] = $this->budgets[$purpose->value] ?? throw new \LogicException('No redemption budget for ' . $purpose->value . '.');
        $id = ('account' === $entry ? 'account_' : '') . $this->scope . '_' . $purpose->value . '-' . $this->keys->hash($client);

        try {
            $lock = $this->locks->createLock($id);
            $lock->acquire(true);

            try {
                $state = $this->storage->fetch($id);
                $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
                $wait = $window->reserve($this->clock->now()->getTimestamp(), $limit, $interval);
                $this->storage->save($window);
            } finally {
                $lock->release();
            }
        } catch (\Throwable) {
            // The exception text may carry a DSN: it is neither logged nor answered.
            $this->securityLogger->error('Link redemption store unavailable, the redemption is refused.', ['event' => 'link_redemption', 'purpose' => $purpose->value, 'result' => 'store_unavailable']);

            throw new Rejected(Rejection::StoreUnavailable);
        }

        if ($wait > 0) {
            $this->securityLogger->warning('Link redemption budget exceeded.', ['event' => 'link_redemption_budget_exceeded', 'purpose' => $purpose->value, 'result' => 'failure', 'key' => $id]);

            throw new Rejected(Rejection::RateLimited, $wait);
        }
    }
}
