<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\LoginBudgets;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Tests\Support\MutableClock;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;
use Symfony\Component\RateLimiter\Storage\InMemoryStorage;

#[Group('critical')]
final class CustomerLoginBudgetsTest extends TestCase
{
    /** @return iterable<string, array{string, string, string, int}> */
    public static function windows(): iterable
    {
        foreach (['login' => 'account_login', 'account_login' => 'login'] as $locked => $other) {
            foreach (['client' => 25, 'account_client' => 5, 'account' => 20, 'global' => 300] as $window => $limit) {
                yield $locked . ' ' . $window => [$locked, $other, $window, $limit];
            }
        }
    }

    #[DataProvider('windows')]
    public function testEveryWindowAndItsBackoffAreIsolated(string $locked, string $other, string $window, int $limit): void
    {
        $storage = new InMemoryStorage();
        $locks = new LockFactory(new InMemoryStore());
        $keys = new ClientKey('unit-test-secret-0123456789');
        $clock = new MutableClock();
        $config = [
            'client' => [
                'limit'    => 25,
                'interval' => 60,
            ],
            'account_client' => [
                'limit'    => 5,
                'interval' => 60,
            ],
            'account' => [
                'limit'    => 20,
                'interval' => 3600,
            ],
            'global' => [
                'limit'    => 300,
                'interval' => 3600,
            ],
        ];
        $attacked = new LoginBudgets($storage, $locks, $keys, $clock, new NullLogger(), $config, $locked);
        $untouched = new LoginBudgets($storage, $locks, $keys, $clock, new NullLogger(), $config, $other);
        $email = $client = '';

        for ($i = 0; $i <= $limit; ++$i) {
            $email = \in_array($window, ['account_client', 'account'], true) ? 'same@example.org' : 'account' . $i . '@example.org';
            $client = \in_array($window, ['client', 'account_client'], true) ? '192.0.2.1' : '192.0.2.' . $i;

            try {
                $reserved = $attacked->admit($email, $client);
                self::assertLessThan($limit, $i, 'The next admission must be refused.');
                $attacked->settle($email, true, $reserved);
            } catch (Rejected $refusal) {
                self::assertSame($limit, $i);
                self::assertSame(Rejection::RateLimited, $refusal->reason);
            }
        }
        $reserved = $untouched->admit($email, $client);
        $untouched->settle($email, false, $reserved);
        self::assertSame($clock->now()->getTimestamp(), $reserved);
    }
}
