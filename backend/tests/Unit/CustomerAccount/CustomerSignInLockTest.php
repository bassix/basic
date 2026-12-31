<?php

declare(strict_types=1);

namespace App\Tests\Unit\CustomerAccount;

use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\CustomerAccount\Application\CustomerCredentials;
use App\Core\CustomerAccount\Application\CustomerSignIn;
use App\Core\CustomerAccount\Application\CustomerSignInFailed;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Tests\Support\FixedClock;
use App\Tests\Support\SpyPasswordHasher;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

/**
 * The order of password check and customer lock at the customer sign-in (plan 31, R-31-56, AK-31-13). A lock that is
 * held during the comparison makes the second of two simultaneous attempts wait, and only when the address has an
 * account: the pair of answers then tells who has one. So the comparison runs before any lock, a refused attempt never
 * asks for one, and only a matching password takes the lock under which the account is read again.
 */
#[Group('critical')]
final class CustomerSignInLockTest extends TestCase
{
    private const string ADDRESS = 'carla@example.org';

    private const string PASSWORD = 'a sentence that carla remembers';

    private const string ACCOUNT = '0193f5f0-0000-7000-8000-00000000acc0';

    private const string CUSTOMER = '0193f5f0-0000-7000-8000-00000000c057';

    private InMemoryStore $store;

    private SpyPasswordHasher $hasher;

    /** @var list<string> every lock key the use case asked for */
    private array $asked = [];

    /** @var list<bool> for each comparison, whether the customer lock was free while it ran */
    private array $freeAtComparison = [];

    /** @var list<bool> for each recorded sign-in, whether the customer lock was held while it ran */
    private array $heldAtSignIn = [];

    /** What the store answers to the compare that records the sign-in. */
    private bool $recorded = true;

    protected function setUp(): void
    {
        $this->store = new InMemoryStore();
        $this->hasher = new SpyPasswordHasher();
    }

    /** @return iterable<string, array{?CustomerCredentials, string, string}> */
    public static function refusals(): iterable
    {
        yield 'no customer or no account' => [null, self::PASSWORD, 'unknown'];

        yield 'an account without a password' => [self::credentials(hash: null, active: false), self::PASSWORD, 'inactive'];

        yield 'a deactivated account or a customer in the trash' => [self::credentials(active: false), self::PASSWORD, 'inactive'];

        yield 'a wrong password' => [self::credentials(), 'not the sentence of carla', 'wrong_password'];
    }

    #[DataProvider('refusals')]
    public function testARefusedAttemptComparesOnceAndNeverAsksForALock(?CustomerCredentials $stored, string $password, string $reason): void
    {
        // Staff hold the customer lock during this attempt, as a change of this customer would.
        $staff = new LockFactory($this->store)->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)));
        self::assertTrue($staff->acquire());
        $signIn = $this->signIn([$stored]);

        try {
            $signIn(self::ADDRESS, $password);
            self::fail('The attempt must be refused.');
        } catch (CustomerSignInFailed $failed) {
            self::assertSame($reason, $failed->reason);
        }
        self::assertCount(1, $this->hasher->verified, 'Exactly one comparison.');
        self::assertSame([$stored?->passwordHash], $this->hasher->verified, 'Without a stored hash the hasher compares with its fixed one.');
        self::assertSame([], $this->asked, 'A refused attempt neither takes nor waits for a lock, so it answers while staff hold it.');
        self::assertSame([], $this->heldAtSignIn);
        $staff->release();
    }

    public function testAMatchingPasswordIsComparedBeforeTheLockAndSignedInUnderIt(): void
    {
        $stored = self::credentials();
        $account = $this->signIn([$stored, $stored])(self::ADDRESS, self::PASSWORD);

        self::assertSame(self::ACCOUNT, $account->id);
        self::assertSame([true], $this->freeAtComparison, 'No lock is held while the password is compared.');
        self::assertSame([CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER))], $this->asked, 'Then the lock staff changes take.');
        self::assertSame([true], $this->heldAtSignIn, 'The second read and the sign-in run under it.');
        self::assertTrue(new LockFactory($this->store)->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)))->acquire(), 'And it is released afterwards.');
    }

    /** @return iterable<string, array{?CustomerCredentials}> */
    public static function changes(): iterable
    {
        yield 'the account is gone' => [null];

        yield 'the person belongs to another customer now (R-31-122)' => [self::credentials(customer: '0193f5f0-0000-7000-8000-00000000c058')];

        yield 'another account holds the address now' => [self::credentials(account: '0193f5f0-0000-7000-8000-00000000acc1')];

        yield 'deactivated or trashed in the meantime' => [self::credentials(active: false)];

        yield 'a new security version' => [self::credentials(version: 2)];

        yield 'a new password' => [self::credentials(hash: 'hash-of:another sentence entirely')];

        yield 'the password was taken away' => [self::credentials(hash: null)];
    }

    /** The lock is what makes this second read final: a staff change waits for it or has finished before it. */
    #[DataProvider('changes')]
    public function testAnAccountThatChangedAfterTheComparisonIsNotSignedIn(?CustomerCredentials $now): void
    {
        $signIn = $this->signIn([self::credentials(), $now]);

        try {
            $signIn(self::ADDRESS, self::PASSWORD);
            self::fail('The attempt must be refused.');
        } catch (CustomerSignInFailed $failed) {
            self::assertSame(['changed', self::ACCOUNT], [$failed->reason, $failed->accountId]);
        }
        self::assertCount(1, $this->hasher->verified, 'Still one comparison.');
        self::assertSame([], $this->heldAtSignIn, 'No sign-in was recorded.');
        self::assertTrue(new LockFactory($this->store)->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)))->acquire(), 'The lock is released after the refusal.');
    }

    /**
     * Without the lock, or after it ran out, the second read is no longer final. The statement that records the
     * sign-in compares once more, and a sign-in it does not record is refused.
     */
    public function testASignInThatTheStoreDoesNotRecordIsRefused(): void
    {
        $this->recorded = false;
        $signIn = $this->signIn([self::credentials(), self::credentials()]);

        try {
            $signIn(self::ADDRESS, self::PASSWORD);
            self::fail('The attempt must be refused.');
        } catch (CustomerSignInFailed $failed) {
            self::assertSame(['changed', self::ACCOUNT], [$failed->reason, $failed->accountId]);
        }
        self::assertSame([true], $this->heldAtSignIn, 'The compare ran once, under the lock.');
        self::assertTrue(new LockFactory($this->store)->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)))->acquire(), 'The lock is released after the refusal.');
    }

    /** @param list<?CustomerCredentials> $reads what the account store answers, one entry per read */
    private function signIn(array $reads): CustomerSignIn
    {
        $accounts = $this->createMock(CustomerAccounts::class);
        $accounts->expects(self::exactly(\count($reads)))->method('credentialsOf')->with(self::ADDRESS)->willReturn(...$reads);
        $accounts->method('signedIn')->willReturnCallback(function (string $accountId, int $securityVersion): bool {
            self::assertSame([self::ACCOUNT, 1], [$accountId, $securityVersion], 'The compare names the account as it was read.');
            $this->heldAtSignIn[] = !$this->free();

            return $this->recorded;
        });
        $hasher = $this->hasher;
        $observed = new readonly class($hasher, function (): void {
            $this->freeAtComparison[] = $this->free();
        }) implements \App\Core\Identity\Application\PasswordHasher {
            public function __construct(private SpyPasswordHasher $spy, private \Closure $onVerify)
            {
            }

            public function hash(\App\Core\Identity\Domain\PlainPassword $password): string
            {
                return $this->spy->hash($password);
            }

            public function verify(?string $hash, \App\Core\Identity\Domain\PlainPassword $password): bool
            {
                ($this->onVerify)();

                return $this->spy->verify($hash, $password);
            }
        };
        $locks = new class($this->store, function (string $key): void {
            $this->asked[] = $key;
        }) extends LockFactory {
            public function __construct(InMemoryStore $store, private readonly \Closure $onCreate)
            {
                parent::__construct($store);
            }

            #[\Override]
            public function createLock(string $resource, ?float $ttl = 300.0, bool $autoRelease = true): \Symfony\Component\Lock\SharedLockInterface
            {
                ($this->onCreate)($resource);

                return parent::createLock($resource, $ttl, $autoRelease);
            }
        };

        return new CustomerSignIn($accounts, $observed, new FixedClock(), $locks);
    }

    /** Whether a second holder could take the customer lock right now. */
    private function free(): bool
    {
        $probe = new LockFactory($this->store)->createLock(CustomerSignIn::lockKey(new CustomerId(self::CUSTOMER)));
        $free = $probe->acquire();

        if ($free) {
            $probe->release();
        }

        return $free;
    }

    private static function credentials(?string $hash = 'hash-of:' . self::PASSWORD, bool $active = true, int $version = 1, string $account = self::ACCOUNT, string $customer = self::CUSTOMER): CustomerCredentials
    {
        return new CustomerCredentials(new CustomerAccount($account, new PersonId('0193f5f0-0000-7000-8000-00000000be50'), new CustomerId($customer), $version, $active, 'Carla Customer'), $hash, 'carla@example.org', 'en');
    }
}
