<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use App\Core\Customers\Application\Person\CustomerAccess;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerRecordSet;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonMentions;
use App\Core\Customers\Infrastructure\Persistence\Person\ErasePeople;
use App\Core\Customers\Infrastructure\Persistence\Person\RetainedPeople;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Module\ModuleRegistry;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\InterleavedPeople;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\NullStore;
use Symfony\Component\Messenger\MessageBusInterface;

/**
 * "Delete module data" and the privacy probe count and erase customers of the person model whatever the availability
 * of the customer area (#2506, INV-10): this test runs on the default kernel, where it is not available.
 */
#[Group('critical')]
final class PersonRetentionTest extends KernelTestCase
{
    private Connection $db;

    private AccountErasureRecorder $ledger;

    protected function setUp(): void
    {
        self::bootKernel();
        $this->ledger = new AccountErasureRecorder();
        self::getContainer()->set(AccountErasureLedger::class, $this->ledger);
        $this->db = self::getContainer()->get(Connection::class);
        self::assertFalse(self::getContainer()->get(ModuleGate::class)->isAvailable(ModuleRegistry::CUSTOMER_ACCOUNT));
    }

    public function testCustomersCountAsPeopleBesideTheAccountsOfToday(): void
    {
        $probe = self::getContainer()->get(RetainedPeople::class);
        self::assertFalse($probe->existsFor(ModuleRegistry::CUSTOMERS));
        $this->customer('a', 'a@example.org', 'active');
        $this->customer('b', 'b@example.org', 'trash');
        self::assertTrue($probe->existsFor(ModuleRegistry::CUSTOMERS));
        self::assertFalse($probe->existsFor(ModuleRegistry::NEWSLETTER));
        $counts = self::getContainer()->get(ModuleDataDeletion::class)->counts(ModuleRegistry::CUSTOMERS);
        self::assertSame(2, $counts['people']);
        self::assertSame(0, $counts['customers'], 'The key of today\'s accounts is not overwritten.');
        self::assertSame(['a', 'b'], iterator_to_array((function () use ($probe): iterable {
            foreach ($probe->targets() as $type => $id) {
                self::assertSame('people', $type);

                yield $id;
            }
        })(), false));
    }

    public function testADeletionBatchErasesCustomerAddressBookAndAccountAfterTheLedgerEntry(): void
    {
        $this->customer('a', 'a@example.org', 'active');
        $this->customer('keep', 'keep@example.org', 'active');
        $this->db->insert('customer_address', ['id' => 'address', 'customer_id' => 'a', 'source' => 'staff', 'created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00', 'postal' => '{}']);
        $this->db->insert('customer_account', ['id' => 'account', 'person_id' => 'person-a', 'status' => 'active', 'security_version' => 1, 'version' => 1, 'created_at' => '2031-03-01 10:00:00']);
        $eraser = self::getContainer()->get(ErasePeople::class);
        self::assertFalse($eraser->erase(ModuleRegistry::NEWSLETTER, 'people', 'a'), 'Another module never erases customers.');
        self::assertFalse($eraser->erase(ModuleRegistry::CUSTOMERS, 'customers', 'a'), 'Accounts of today belong to the other eraser.');

        self::getContainer()->get(ModuleDataDeletion::class)(new EraseModuleBatch(ModuleRegistry::CUSTOMERS, 'operator', [['people', 'a'], ['people', 'a']]));
        self::assertSame(['keep'], $this->db->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame(['person-keep'], $this->db->fetchFirstColumn('SELECT id FROM customer_person'));
        self::assertSame([0, 0], [(int) $this->db->fetchOne('SELECT COUNT(*) FROM customer_address'), (int) $this->db->fetchOne('SELECT COUNT(*) FROM customer_account')]);
        self::assertSame(['person-a', 'a', 'a'], $this->ledger->recorded, 'A retried target is a finished deletion.');
    }

    /**
     * What the customer area keeps of a customer goes with the customer, also where the area is not available: the
     * session rows of the sign-in are removed by "Delete module data" (R-31-59), and the row of another customer stays.
     */
    public function testADeletionBatchRemovesTheSessionRowsOfItsCustomersInOnePass(): void
    {
        $leaving = '0193f5f0-0000-7000-8000-0000000000a1';
        $following = '0193f5f0-0000-7000-8000-0000000000c3';
        $staying = '0193f5f0-0000-7000-8000-0000000000b2';
        $this->customer($leaving, 'leaving@example.org', 'active');
        $this->customer($following, 'following@example.org', 'trash');
        $this->customer($staying, 'staying@example.org', 'active');
        // The deletion with the real store behind a recorder of its passes over the session table.
        $container = self::getContainer();
        $people = new InterleavedPeople($container->get(People::class));
        $manage = new ManagePeople($people, $container->get(CustomerContacts::class), $container->get(PersonInput::class), $container->get(Transaction::class), new LockFactory(new NullStore()), $container->get(ClientKey::class), $container->get(Clock::class), $container->get(AreaErasures::class), $container->get(CustomerRecordSet::class), $container->get(IsolatedTransaction::class), $container->get(CustomerAccess::class), $container->get(PersonMentions::class), $container->get(BulkRows::class), new NullLogger());
        $delete = new ModuleDataDeletion([], [new ErasePeople($manage)], $container->get(Transaction::class), self::createStub(MessageBusInterface::class), new NullLogger());

        foreach (['session-of-leaving' => $leaving, 'second-of-leaving' => $leaving, 'session-of-following' => $following, 'session-of-staying' => $staying] as $session => $customer) {
            // The payload as the session handler stores it names person and customer as serialized strings.
            $payload = '_sf2_attributes|' . serialize(['_security_customer' => serialize(['personId' => $this->personOf($customer), 'customerId' => $customer])]);
            $this->db->insert('customer_session', ['sess_id' => $session, 'sess_data' => $payload, 'sess_lifetime' => 43200, 'sess_time' => 1930212000], ['sess_data' => ParameterType::LARGE_OBJECT]);
        }

        $delete(new EraseModuleBatch(ModuleRegistry::CUSTOMERS, 'operator', [['people', $leaving], ['people', $following]]));
        self::assertSame([$staying], $this->db->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame(['session-of-staying'], $this->db->fetchFirstColumn('SELECT sess_id FROM customer_session'));
        self::assertSame([[$leaving, $following]], $people->ended, 'The session table is read once for the batch, not once per customer.');

        // A batch that died before its pass over the sessions runs again when nobody knows the persons any more.
        $this->db->insert('customer_session', ['sess_id' => 'left-behind', 'sess_data' => serialize(['personId' => $this->personOf($leaving), 'customerId' => $leaving]), 'sess_lifetime' => 43200, 'sess_time' => 1930212000], ['sess_data' => ParameterType::LARGE_OBJECT]);
        $delete(new EraseModuleBatch(ModuleRegistry::CUSTOMERS, 'operator', [['people', $leaving], ['people', $following]]));
        self::assertSame(['session-of-staying'], $this->db->fetchFirstColumn('SELECT sess_id FROM customer_session'));
    }

    public function testAFailedLedgerAppendStopsTheBatchBeforeAnyRowIsRemoved(): void
    {
        $this->customer('a', 'a@example.org', 'trash');
        $this->ledger->fail = true;

        $stopped = false;

        try {
            self::getContainer()->get(ModuleDataDeletion::class)(new EraseModuleBatch(ModuleRegistry::CUSTOMERS, 'operator', [['people', 'a']]));
        } catch (\RuntimeException|\App\Core\Shared\Application\Rejected) {
            $stopped = true;
        }
        self::assertTrue($stopped, 'A failed ledger append stops the batch.');
        self::assertSame(['a'], $this->db->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame([], $this->ledger->recorded);
    }

    private function customer(string $id, string $email, string $status): void
    {
        $dates = ['created_at' => '2031-03-01 10:00:00', 'updated_at' => '2031-03-01 10:00:00'];
        $this->db->insert('customer', ['id' => $id, 'kind' => 'person', 'source' => 'staff', 'status' => $status, 'revision' => 1] + $dates);
        $this->db->insert('customer_person', ['id' => $this->personOf($id), 'customer_id' => $id, 'email' => $email, 'locale' => 'en', 'profile_source' => 'staff'] + $dates);
        $this->db->update('customer', ['main_person_id' => $this->personOf($id)], ['id' => $id]);
    }

    private function personOf(string $customer): string
    {
        return 36 === \strlen($customer) ? '1' . substr($customer, 1) : 'person-' . $customer;
    }
}
