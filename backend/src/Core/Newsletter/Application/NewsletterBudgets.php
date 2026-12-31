<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Shared\Application\AntiSpam\BudgetWindow;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\RateLimiter\Storage\StorageInterface;

/**
 * The limits of the newsletter forms (R-30-12, numbers in `app.newsletter.budgets`, nothing hard-coded): sign-ups per
 * client and per address, a global budget of confirmation mails, and redemption attempts of the confirmation link per
 * client. Fixed windows on the application clock under the key's lock; keys are HMAC hashes, never the address. A store
 * or lock failure refuses with 503 `store_unavailable` (fail closed). The address is the only input whose existence
 * must stay hidden, so an exhausted budget is never shown as a refusal by the sign-up (the caller answers the same 202).
 */
final readonly class NewsletterBudgets
{
    /** @param array{client: array{limit: int, interval: int}, email: array{limit: int, interval: int}, mails: array{limit: int, interval: int}, waiting: array{limit: int, interval: int}, test: array{limit: int, interval: int}, test_site: array{limit: int, interval: int}, redeem: array{limit: int, interval: int}} $budgets */
    public function __construct(
        private StorageInterface $storage,
        private LockFactory $locks,
        private ClientKey $keys,
        private Clock $clock,
        private LoggerInterface $securityLogger,
        private array $budgets,
    ) {
    }

    /** @return bool false when the client or the address used up its sign-ups */
    public function admitSignup(string $client, string $email): bool
    {
        return $this->guard(function () use ($client, $email): bool {
            $client = $this->reserve('client', $this->keys->hash($client));
            $address = $this->reserve('email', $this->keys->emailKey($email));

            return 0 === $client && 0 === $address;
        });
    }

    /** @return bool false when the global budget of confirmation mails of the hour is used up */
    public function admitMail(): bool
    {
        return $this->guard(fn (): bool => 0 === $this->reserve('mails', 'all'));
    }

    /** @return bool false when the hourly cap of mails to imported rows that waited is used up (the task tries again next hour) */
    public function admitWaiting(): bool
    {
        return $this->guard(fn (): bool => 0 === $this->reserve('waiting', 'all'));
    }

    /** Count budget refusals under the mail window lock; no visitor data is stored. */
    public function refuseSignup(): void
    {
        $this->guard(function (): void {
            $lock = $this->locks->createLock('newsletter_mails-all');
            $lock->acquire(true);

            try {
                $window = $this->mailWindow();

                if (!$window instanceof BudgetWindow) {
                    return;
                }
                $id = 'newsletter_refused-' . $window->windowStart();
                $state = $this->storage->fetch($id);
                $counter = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
                $counter->reserve($this->clock->now()->getTimestamp(), PHP_INT_MAX, BudgetWindow::RESET_AFTER);
                $this->storage->save($counter);
            } finally {
                $lock->release();
            }
        });
    }

    /** @return array{resetsAt: ?string, mails: array{used: int, limit: int}, refused: int, waiting: array{limit: int}} */
    public function signupProtection(): array
    {
        return $this->guard(function (): array {
            $window = $this->mailWindow();
            $counter = $window instanceof BudgetWindow ? $this->storage->fetch('newsletter_refused-' . $window->windowStart()) : null;
            $reset = $window instanceof BudgetWindow ? $window->windowStart() + $this->budgets['mails']['interval'] : null;

            return [
                'resetsAt' => null === $reset ? null : new \DateTimeImmutable('@' . $reset)->setTimezone(new \DateTimeZone('UTC'))->format(\DATE_ATOM),
                'mails'    => ['used' => $window?->count() ?? 0, 'limit' => $this->budgets['mails']['limit']],
                'refused'  => $counter instanceof BudgetWindow ? $counter->count() : 0,
                'waiting'  => ['limit' => $this->budgets['waiting']['limit']],
            ];
        });
    }

    /** @throws Rejected 429 with the wait in seconds, or 503: test mails of one administrator or editor per hour (R-30-32) */
    public function admitTest(string $actor, int $mails): void
    {
        $wait = $this->guard(function () use ($actor, $mails): int {
            $wait = 0;

            for ($i = 0; $i < $mails && 0 === $wait; ++$i) {
                $wait = $this->reserve('test', $this->keys->hash($actor));

                if (0 === $wait) {
                    $wait = $this->reserve('test_site', 'all');
                }
            }

            return $wait;
        });

        if ($wait > 0) {
            throw new Rejected(Rejection::RateLimited, $wait);
        }
    }

    /** @throws Rejected 429 with the wait in seconds, or 503 */
    public function admitRedemption(string $client): void
    {
        $wait = $this->guard(fn (): int => $this->reserve('redeem', $this->keys->hash($client)));

        if ($wait > 0) {
            throw new Rejected(Rejection::RateLimited, $wait);
        }
    }

    private function mailWindow(): ?BudgetWindow
    {
        $state = $this->storage->fetch('newsletter_mails-all');

        return $state instanceof BudgetWindow && $state->count() > 0 && $state->windowStart() + $this->budgets['mails']['interval'] > $this->clock->now()->getTimestamp() ? $state : null;
    }

    /**
     * @template T
     *
     * @param \Closure(): T $work
     *
     * @return T
     */
    private function guard(\Closure $work): mixed
    {
        try {
            return $work();
        } catch (\Throwable) {
            // The exception text may carry a DSN: it is neither logged nor answered.
            $this->securityLogger->error('Newsletter limiter store unavailable, the request is refused.', ['event' => 'newsletter_budget', 'result' => 'store_unavailable']);

            throw new Rejected(Rejection::StoreUnavailable);
        }
    }

    private function reserve(string $budget, string $key): int
    {
        ['limit' => $limit, 'interval' => $interval] = $this->budgets[$budget];
        $id = 'newsletter_' . $budget . '-' . $key;
        $lock = $this->locks->createLock($id);
        $lock->acquire(true);

        try {
            $state = $this->storage->fetch($id);
            $window = $state instanceof BudgetWindow ? $state : new BudgetWindow($id);
            $wait = $window->reserve($this->clock->now()->getTimestamp(), $limit, $interval);
            $this->storage->save($window);

            return $wait;
        } finally {
            $lock->release();
        }
    }
}
