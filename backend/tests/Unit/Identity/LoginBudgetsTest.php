<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\LoginBudgets;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\BrokenLockStore;
use App\Tests\Support\MutableClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;

/**
 * Requests in flight (R-95-62): every admission reserves its unit before the password check, so requests that are
 * admitted together can never exceed the account or the global budget; a success gives the unit back.
 */
#[Group('critical')]
final class LoginBudgetsTest extends TestCase
{
    public function testRequestsInFlightCannotOverrunTheGlobalBudget(): void
    {
        $budgets = $this->budgets(global: 3);
        $reservedAt = $budgets->admit('a@example.org', '192.0.2.1');
        $budgets->admit('b@example.org', '192.0.2.2');
        $budgets->admit('c@example.org', '192.0.2.3');

        self::assertSame(3600, $this->refusal(static fn (): int => $budgets->admit('d@example.org', '192.0.2.4'))->retryAfter, 'Three admitted, none settled yet.');

        $budgets->settle('a@example.org', false, $reservedAt);
        $budgets->admit('d@example.org', '192.0.2.4');
        self::assertSame(Rejection::RateLimited, $this->refusal(static fn (): int => $budgets->admit('e@example.org', '192.0.2.5'))->reason);
    }

    public function testRequestsInFlightCannotOverrunTheAccountBudget(): void
    {
        $budgets = $this->budgets(account: 2);
        $budgets->admit('anna@example.org', '192.0.2.1');
        $budgets->admit('ANNA@example.org', '192.0.2.2');

        self::assertSame(60, $this->refusal(static fn (): int => $budgets->admit('anna@example.org', '192.0.2.3'))->retryAfter);
        $budgets->admit('bert@example.org', '192.0.2.3');
    }

    public function testAnAccountRefusedByTheGlobalBudgetKeepsNoUnit(): void
    {
        $clock = new MutableClock();
        $budgets = $this->budgets(account: 1, global: 1, clock: $clock);
        $budgets->settle('bert@example.org', true, $budgets->admit('bert@example.org', '192.0.2.1'));

        $this->refusal(static fn (): int => $budgets->admit('anna@example.org', '192.0.2.2'));
        $clock->advance(3600);
        $budgets->settle('anna@example.org', true, $budgets->admit('anna@example.org', '192.0.2.2'));
        self::assertSame(60, $this->refusal(static fn (): int => $budgets->admit('anna@example.org', '192.0.2.3'))->retryAfter, 'One failure tripped the account, not two.');
    }

    public function testASuccessFromAnEarlierWindowGivesNothingBackToTheNextOne(): void
    {
        $clock = new MutableClock();
        $budgets = $this->budgets(global: 2, clock: $clock);
        $budgets->settle('x@example.org', true, $budgets->admit('x@example.org', '192.0.2.9'));
        $clock->advance(3599);
        $pending = $budgets->admit('a@example.org', '192.0.2.1');

        $clock->advance(1);
        $budgets->settle('b@example.org', true, $budgets->admit('b@example.org', '192.0.2.2'));
        $budgets->settle('a@example.org', false, $pending);
        $budgets->admit('c@example.org', '192.0.2.3');

        self::assertSame(3600, $this->refusal(static fn (): int => $budgets->admit('d@example.org', '192.0.2.4'))->retryAfter, 'The new window holds two failures; the old success refunded nothing into it.');
    }

    public function testABrokenLockStoreClosesTheDoor(): void
    {
        $budgets = new LoginBudgets(new InMemoryStorage(), new LockFactory(new BrokenLockStore()), new ClientKey('unit-test-secret-0123456789'), new MutableClock(), new NullLogger(), $this->config(20, 300));

        self::assertSame(Rejection::StoreUnavailable, $this->refusal(static fn (): int => $budgets->admit('anna@example.org', '192.0.2.1'))->reason);
        self::assertSame(Rejection::StoreUnavailable, $this->refusal(static fn () => $budgets->settle('anna@example.org', true, 0))->reason);
    }

    private function budgets(int $account = 20, int $global = 300, ?MutableClock $clock = null): LoginBudgets
    {
        return new LoginBudgets(new InMemoryStorage(), new LockFactory(new InMemoryStore()), new ClientKey('unit-test-secret-0123456789'), $clock ?? new MutableClock(), new NullLogger(), $this->config($account, $global));
    }

    /** @return array{client: array{limit: int, interval: int}, account_client: array{limit: int, interval: int}, account: array{limit: int, interval: int}, global: array{limit: int, interval: int}} */
    private function config(int $account, int $global): array
    {
        return ['client' => ['limit' => 25, 'interval' => 60], 'account_client' => ['limit' => 5, 'interval' => 60], 'account' => ['limit' => $account, 'interval' => 3600], 'global' => ['limit' => $global, 'interval' => 3600]];
    }

    private function refusal(\Closure $attempt): Rejected
    {
        try {
            $attempt();
        } catch (Rejected $rejected) {
            return $rejected;
        }

        self::fail('The attempt was admitted.');
    }
}
