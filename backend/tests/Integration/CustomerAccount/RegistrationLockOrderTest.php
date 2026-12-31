<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Application\ConfirmCustomerRegistration;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Application\RegisterCustomer;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\SpyPasswordHasher;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\InMemoryStore;

/**
 * Everything that changes a registration takes its locks in one order: the address, the registration, the customer
 * (#2512, plan 31, 8.1). Two steps that took them the other way round would wait for each other. That a step waits for
 * a lock somebody else holds is shown by RegistrationConcurrencyTest.
 */
#[Group('critical')]
final class RegistrationLockOrderTest extends KernelTestCase
{
    use CustomerAccounts;
    use CustomerRegistrations;

    private const string ADDRESS = 'order@example.org';

    /** @var list<string> */
    private array $steps = [];

    /** @var list<string> the keys of the addresses in the order they were taken */
    private array $addresses = [];

    protected function setUp(): void
    {
        self::bootKernel();
        $note = function (string $sign, Key $key): void {
            $name = match (true) {
                str_starts_with((string) $key, 'customer-email-') => 'address',
                str_starts_with((string) $key, 'registration-')   => 'registration',
                str_starts_with((string) $key, 'customer-')       => 'customer',
                default                                           => null,
            };

            if (null !== $name) {
                $this->steps[] = $sign . $name;
            }

            if ('+address' === $sign . $name) {
                $this->addresses[] = (string) $key;
            }
        };
        $store = new class($note) extends InMemoryStore {
            /** @param \Closure(string, Key): void $note */
            public function __construct(private readonly \Closure $note)
            {
            }

            #[\Override]
            public function save(Key $key): void
            {
                parent::save($key);
                ($this->note)('+', $key);
            }

            #[\Override]
            public function delete(Key $key): void
            {
                parent::delete($key);
                ($this->note)('-', $key);
            }
        };
        $container = self::getContainer();
        $container->set('app.limiter_lock_factory', new LockFactory($store));
        $container->set(Clock::class, new MutableClock());
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->set(AccountErasureLedger::class, new AccountErasureRecorder());
        $container->get(SettingsSeeder::class)->seed();
        self::registrationMode('open');
    }

    public function testEveryStepTakesAddressRegistrationAndCustomerInThisOrder(): void
    {
        $two = ['+address', '+registration', '-registration', '-address'];
        self::assertSame($two, $this->locksOf(static fn () => self::getContainer()->get(RegisterCustomer::class)('198.51.100.20', ['email' => self::ADDRESS, 'locale' => 'en'])));
        $token = self::tokenOf(self::mailsOf('account-confirm')[0]);
        self::customerWith(self::ADDRESS, null);
        self::assertSame(
            ['+address', '+registration', '+customer', '-customer', '-registration', '-address'],
            $this->locksOf(static fn () => self::getContainer()->get(ConfirmCustomerRegistration::class)('198.51.100.20', $token, self::NEW_CUSTOMER_PASSWORD)),
        );
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM customer_registration'));

        $manage = self::getContainer()->get(ManageRegistrations::class);
        $id = self::registrationOf('staff@example.org');
        self::assertSame($two, $this->locksOf(static fn () => $manage->trash('operator', $id, 1)));
        self::assertSame($two, $this->locksOf(static fn () => $manage->restore('operator', $id, 2)));
        $manage->trash('operator', $id, 3);
        self::assertSame($two, $this->locksOf(static fn () => $manage->delete('operator', $id, 4)));
        // The deletion of a customer takes the registrations of the address along, so it holds the address as well. So does
        // the trash: a registration must not renew the invitation of somebody who is just moved there.
        $customer = self::customerWith('staff@example.org', null)['customer'];
        self::assertSame(['+address', '+customer', '-customer', '-address'], $this->locksOf(static fn () => self::getContainer()->get(ManagePeople::class)->trash('operator', $customer, 1)));
        self::assertSame(['+address', '+customer', '-customer', '-address'], $this->locksOf(static fn () => self::getContainer()->get(ManagePeople::class)->delete('operator', $customer, 2)));
        // A new address holds the old one too: a registration there must not renew the invitation of somebody who leaves it.
        $moving = self::customerWith('from@example.org', 'invited')['customer'];
        $both = ['+address', '+address', '+customer', '-customer', '-address', '-address'];
        $edit = static fn (int $version, string $to): \Closure => static fn () => self::getContainer()->get(ManagePeople::class)->edit('operator', $moving, ['version' => $version, 'mainPerson' => ['email' => $to]]);
        $this->addresses = [];
        self::assertSame($both, $this->locksOf($edit(1, 'to@example.org')));
        self::assertSame($both, $this->locksOf($edit(2, 'from@example.org')));
        self::assertCount(2, array_unique($this->addresses));
        self::assertSame(\array_slice($this->addresses, 0, 2), \array_slice($this->addresses, 2), 'There and back in one order, so two who swap their addresses never wait for each other.');
        self::assertSame(['+address', '+customer', '-customer', '-address'], $this->locksOf($edit(3, 'from@example.org')), 'One address is held once.');
        // Two persons, two addresses, held in one order whoever is the older one (R-31-121).
        $order = [];

        foreach ([false, true] as $first) {
            $customer = self::customerWith('one@example.org', null)['customer'];
            self::personBeside($customer, 'two@example.org', 'invited', $first);
            $this->addresses = [];
            self::assertSame($both, $this->locksOf(static fn () => self::getContainer()->get(ManagePeople::class)->trash('operator', $customer, 1)));
            self::assertSame($both, $this->locksOf(static fn () => self::getContainer()->get(ManagePeople::class)->delete('operator', $customer, 2)));
            $order[] = $this->addresses;
        }
        self::assertCount(2, array_unique($order[0]));
        self::assertSame($order[0], $order[1]);
        self::assertSame(\array_slice($order[0], 0, 2), \array_slice($order[0], 2));
        $retained = self::registrationOf('module@example.org');
        self::assertSame($two, $this->locksOf(static fn () => $manage->eraseRetained($retained)));
        self::registrationOf('overdue@example.org', since: '2031-01-01 10:00:00');
        self::assertSame($two, $this->locksOf(static fn () => $manage->expireOverdue()));
    }

    /**
     * @param \Closure(): mixed $work
     *
     * @return list<string>
     */
    private function locksOf(\Closure $work): array
    {
        $this->steps = [];
        $work();

        return $this->steps;
    }
}
