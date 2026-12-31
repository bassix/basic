<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use App\Core\Customers\Application\Person\CustomerAccess;
use App\Core\Customers\Application\Person\CustomerContacts;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\CustomerRecordSet;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\PersonInput;
use App\Core\Customers\Application\Person\PersonMentions;
use App\Core\Customers\Application\Person\PersonRecord;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Domain\Person\Customer;
use App\Core\Customers\Domain\Person\CustomerKind;
use App\Core\Customers\Domain\Person\Person;
use App\Core\Customers\Domain\Person\Source;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalPeople;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\IsolatedTransaction;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\InterleavedPeople;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception as DriverFailure;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\NullStore;

/**
 * What still holds when the locks of `ManagePeople` hold nobody back (#2506): the lock store here never blocks, and
 * another writer comes in between. The unique index is then the last guard of one customer per address (R-31-01), the
 * revision is the last guard of a change, and a failing store costs a bulk request no result it already has.
 * PersonConcurrencyTest races real processes; this test puts the other writer at the exact instant. CI runs it on
 * SQLite, MariaDB and PostgreSQL.
 */
#[Group('critical')]
final class PersonLastGuardsTest extends KernelTestCase
{
    private Connection $db;

    private InterleavedPeople $people;

    private TestHandler $log;

    private AccountErasureRecorder $ledger;

    private ManagePeople $manage;

    protected function setUp(): void
    {
        self::bootKernel();
        $container = self::getContainer();
        $this->db = $container->get(Connection::class);
        $this->people = new InterleavedPeople($container->get(People::class));
        $this->log = new TestHandler();
        $this->ledger = new AccountErasureRecorder();
        $container->set(AccountErasureLedger::class, $this->ledger);
        $this->manage = new ManagePeople(
            $this->people,
            $container->get(CustomerContacts::class),
            $container->get(PersonInput::class),
            $container->get(Transaction::class),
            new LockFactory(new NullStore()),
            $container->get(ClientKey::class),
            $container->get(Clock::class),
            $container->get(AreaErasures::class),
            $container->get(CustomerRecordSet::class),
            $container->get(IsolatedTransaction::class),
            $container->get(CustomerAccess::class),
            $container->get(PersonMentions::class),
            $container->get(BulkRows::class),
            new Logger('security', [$this->log]),
        );
    }

    public function testPromotionReturnsItsOwnRevisionWhenAnotherWriterDeletesThePersonAfterUnlock(): void
    {
        $id = new CustomerId($this->manage->create('staff', ['companyName' => 'Workshop'])->customer->id);
        $this->manage->addContactPerson('staff', $id, ['version' => 1, 'lastName' => 'First']);
        $second = $this->manage->addContactPerson('staff', $id, ['version' => 2, 'lastName' => 'Second']);
        self::assertNotNull($second->person);
        $target = new PersonId($second->person->id);
        $this->log->pushProcessor(function (LogRecord $record) use ($id, $target): LogRecord {
            if ('customer_main_changed' === $record->context['event']) {
                $this->manage->erasePerson('other', $id->value, $target->value, 4);
            }

            return $record;
        });
        $result = $this->manage->promote('staff', $id, $target, 3);
        self::assertSame([$target->value, 4], [$result->customer->mainPersonId, $result->customer->revision]);
        self::assertNull($this->people->person($target));
        self::assertSame(5, $this->manage->one($id->value)->customer->revision);
    }

    public function testOnlyOnePromotionWinsAndTheFiftyFirstPersonIsRefused(): void
    {
        $company = $this->manage->create('staff', ['companyName' => 'Workshop']);
        $id = new CustomerId($company->customer->id);
        $ids = [];

        for ($version = 1; $version <= 50; ++$version) {
            $added = $this->manage->addContactPerson('staff', $id, ['version' => $version, 'lastName' => 'Person ' . $version]);
            self::assertNotNull($added->person);
            $ids[] = $added->person->id;
        }

        try {
            $this->manage->addContactPerson('staff', $id, ['version' => 51, 'lastName' => 'Overflow']);
            self::fail('A fifty-first contact.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'persons', 'code' => 'limit']], $error->violations);
        }
        $this->people->first = function (string $owner) use ($ids): void {
            $this->db->executeStatement('UPDATE customer SET main_person_id = ?, revision = revision + 1 WHERE id = ?', [$ids[1], $owner]);
        };

        try {
            $this->manage->promote('staff', $id, new PersonId($ids[2]), 51);
            self::fail('A stale promotion replaced the winner.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        $rows = $this->people->members($id);
        self::assertCount(50, $rows);
        self::assertSame([$ids[1], 52], [$rows[0]->person?->id, $rows[0]->customer->revision]);
    }

    public function testCreationRetriesTheWholeTransactionOnlyTwice(): void
    {
        $this->people->lockFailures = 2;
        $first = $this->manage->create('staff', ['mainPerson' => ['lastName' => 'Postal']]);
        $this->people->lockFailures = 4;

        try {
            $this->manage->create('staff', ['mainPerson' => ['lastName' => 'Failed']]);
            self::fail('Retries were not bounded.');
        } catch (Rejected $failure) {
            self::assertSame(Rejection::StoreUnavailable, $failure->reason);
        }
        self::assertSame(1, $this->people->lockFailures);
        self::assertSame([$first->customer->id], $this->db->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame([$first->customerNumber], $this->db->fetchFirstColumn("SELECT issued FROM customer_number WHERE origin = 'record'"));
    }

    public function testTheUniqueIndexRefusesTheSecondCustomerOfOneAddress(): void
    {
        $first = $this->manage->create('staff', ['mainPerson' => ['email' => 'Race@Example.org']])->customer->id;
        $this->people->blind = 1;

        try {
            $this->manage->create('staff', ['mainPerson' => ['email' => ' race@EXAMPLE.org ']]);
            self::fail('The second customer of one address must be refused.');
        } catch (Rejected $refusal) {
            self::assertSame([Rejection::CustomerExists, 409], [$refusal->reason, $refusal->reason->status()]);
            self::assertSame(['customerId' => $first], $refusal->members);
            self::assertSame([['field' => 'email', 'code' => 'customer']], $refusal->violations);
        }
        self::assertSame(0, $this->people->blind, 'The second writer looked before the first one had committed.');
        self::assertSame([$first], $this->db->fetchFirstColumn('SELECT id FROM customer'), 'No customer without a person is left of the second one.');
        self::assertSame([$first], $this->db->fetchFirstColumn('SELECT customer_id FROM customer_person'));
    }

    public function testALostCompareAndSetFailsOnlyItsOwnRowOfABulkRequest(): void
    {
        [$a, $b, $c] = $this->customers();
        // Another writer changes the second customer after this request has read it and before it writes.
        $this->people->first = function (string $id) use ($b): void {
            if ($id === $b) {
                $this->db->executeStatement('UPDATE customer SET revision = revision + 1 WHERE id = ?', [$b]);
                $this->db->executeStatement("UPDATE customer_person SET first_name = 'Other' WHERE customer_id = ?", [$b]);
            }
        };

        self::assertSame([
            ['id' => $a, 'status' => 'ok'],
            ['id' => $b, 'status' => 'failed', 'code' => 'version_conflict'],
            ['id' => $c, 'status' => 'ok'],
        ], $this->manage->bulk('staff', 'trash', $this->items($a, $b, $c)));
        self::assertSame([$a => 'trash 2', $b => 'active 2', $c => 'trash 2'], $this->states());
        self::assertSame('Other', $this->db->fetchOne('SELECT first_name FROM customer_person WHERE customer_id = ?', [$b]), 'The write of the other one stays.');
    }

    public function testAnUnrelatedExceptionIsNotReportedAsAnUnavailableStore(): void
    {
        [$a] = $this->customers();
        $this->people->first = static function (): never {
            throw new \LogicException('Unexpected row');
        };

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessageIs('Unexpected row');
        $this->manage->bulk('staff', 'trash', $this->items($a));
    }

    public function testARefusedCommitKeepsTheEarlierResultAndStopsTheBatch(): void
    {
        [$a, $b, $c] = $this->customers();
        $attempts = [];
        $this->people->first = function (string $id) use ($b, &$attempts): void {
            $attempts[] = $id;

            if ($id === $b) {
                $this->db->setRollbackOnly();
            }
        };
        $results = $this->manage->bulk('staff', 'trash', $this->items($a, $b, $c));
        self::assertSame([$a, $b], $attempts);
        self::assertSame([$a => 'trash 2', $b => 'active 1', $c => 'active 1'], $this->states());
        self::assertSame([
            ['id' => $a, 'status' => 'ok'],
            ['id' => $b, 'status' => 'failed', 'code' => 'store_unavailable'],
            ['id' => $c, 'status' => 'failed', 'code' => 'store_unavailable'],
        ], $results);
    }

    public function testAFailingStoreStopsABulkRequestAndKeepsTheResultsItHas(): void
    {
        [$a, $b, $c] = $this->customers();
        $failure = $this->driverFailure();
        $this->people->first = static function (string $id) use ($b, $failure): void {
            if ($id === $b) {
                // What DbalPeople makes of a failure of the driver.
                throw new Rejected(Rejection::StoreUnavailable, retryAfter: 1, previous: $failure);
            }
        };

        self::assertSame([
            ['id' => $a, 'status' => 'ok'],
            ['id' => $b, 'status' => 'failed', 'code' => 'store_unavailable'],
            ['id' => $c, 'status' => 'failed', 'code' => 'store_unavailable'],
        ], $this->manage->bulk('staff', 'trash', $this->items($a, $b, $c)));
        self::assertSame([$a => 'trash 2', $b => 'active 1', $c => 'active 1'], $this->states());
        $failed = array_values(array_filter($this->log->getRecords(), static fn (LogRecord $record): bool => 'failure' === $record->context['result']));
        self::assertCount(1, $failed, 'The row that was never tried writes no line.');
        self::assertSame(['customer_trashed', 'store_unavailable', $b, $failure::class], [$failed[0]->context['event'], $failed[0]->context['reason'], $failed[0]->context['customerId'], $failed[0]->context['cause']]);
        self::assertTrue($this->log->hasErrorThatContains('Customer change failed'), 'A failing store is a line for the operator, not a refusal.');
        self::assertStringNotContainsString('no such table', json_encode($this->log->getRecords(), \JSON_THROW_ON_ERROR), 'The message of the driver may quote a value and stays out.');
    }

    public function testARestoreBetweenTheLookAndTheDeletionKeepsTheCustomer(): void
    {
        [$a, $b, $c] = $this->customers();
        $this->manage->bulk('staff', 'trash', $this->items($a, $b, $c));
        self::assertSame([$a => 'trash 2', $b => 'trash 2', $c => 'trash 2'], $this->states());
        $ledger = $this->ledger->recorded;
        [$ofA, $ofB, $ofC] = $this->db->fetchFirstColumn('SELECT main_person_id FROM customer ORDER BY created_at, id');
        self::assertIsString($ofB);
        // Another administrator restores the second customer after this request has seen it in the trash.
        $this->people->first = function (string $id) use ($b): void {
            if ($id === $b) {
                $this->db->executeStatement("UPDATE customer SET status = 'active', trashed_at = NULL, revision = revision + 1 WHERE id = ?", [$b]);
            }
        };

        self::assertSame([
            ['id' => $a, 'status' => 'ok'],
            ['id' => $b, 'status' => 'failed', 'code' => 'version_conflict'],
            ['id' => $c, 'status' => 'ok'],
        ], $this->manage->bulk('staff', 'delete', ['items' => array_map(static fn (string $id): array => ['id' => $id, 'version' => 2], [$a, $b, $c])]));
        self::assertSame([$b => 'active 3'], $this->states(), 'The restored customer stays, at the revision of the restore.');
        self::assertSame([...$ledger, $ofA, $a, $ofC, $c], $this->ledger->recorded, 'The ledger holds no id of a customer or a person who was not deleted.');

        // The same for one request, and for a customer who is gone when the deletion looks again.
        $this->people->first = null;
        self::assertSame([['id' => $b, 'status' => 'ok']], $this->manage->bulk('staff', 'trash', ['items' => [['id' => $b, 'version' => 3]]]));
        $this->people->first = function (string $id): void {
            $this->db->executeStatement('UPDATE customer SET main_person_id = NULL WHERE id = ?', [$id]);
            $this->db->executeStatement('DELETE FROM customer_person WHERE customer_id = ?', [$id]);
            $this->db->executeStatement('DELETE FROM customer WHERE id = ?', [$id]);
        };

        try {
            $this->manage->delete('staff', $b, 4);
            self::fail('A customer who is gone cannot be deleted again.');
        } catch (UnknownPerson) {
            self::assertSame([...$ledger, $ofA, $a, $ofC, $c], $this->ledger->recorded);
        }
    }

    public function testADeletionHoldsOnlyACustomerInTheTrashAtItsRevision(): void
    {
        $store = self::getContainer()->get(People::class);
        [$a] = $this->customers();
        self::assertFalse($store->holdTrashed(new CustomerId($a), 1), 'An active customer is not held.');
        $this->manage->trash('staff', $a, 1);
        self::assertFalse($store->holdTrashed(new CustomerId($a), 1), 'A stale revision is not held.');
        self::assertFalse($store->holdTrashed(new CustomerId('00000000-0000-7000-8000-000000000000'), 2), 'Nobody is not held.');
        self::assertTrue($store->holdTrashed(new CustomerId($a), 2));
    }

    public function testAFailureOfTheDriverLeavesTheStoreAsUnavailable(): void
    {
        $broken = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $people = new DbalPeople($broken, new SessionRows($broken), self::createStub(ForgetMailRecords::class));
        $at = new \DateTimeImmutable('2031-03-01 10:00:00');
        $customer = Customer::created('id', ['kind' => CustomerKind::Person, 'companyName' => null, 'vatId' => null], Source::Staff, null, $at);
        $person = Person::enteredByStaff('person', 'id', 'a@example.org', null, null, 'en', $at);

        foreach ([
            'find'     => static fn (): ?PersonRecord => $people->find(new CustomerId('id')),
            'person'   => static fn (): ?PersonRecord => $people->person(new PersonId('person')),
            'persons'  => static fn (): array => $people->persons(new CustomerId('id')),
            'holderOf' => static fn (): ?array => $people->holderOf('a@example.org'),
            'add'      => static fn () => $people->add($customer, $person),
            'join'     => static fn () => $people->addPerson($person),
            'replace'  => static fn (): bool => $people->replace($customer, $customer, $person),
            'update'   => static fn () => $people->updatePerson($person),
            'hold'     => static fn (): bool => $people->holdTrashed(new CustomerId('id'), 1),
            'erase'    => static fn () => $people->erase(new CustomerId('id')),
            'leave'    => static fn () => $people->erasePerson(new PersonId('person')),
            'sessions' => static fn () => $people->endSessions([new PersonId('person')]),
        ] as $call => $statement) {
            try {
                $statement();
                self::fail($call);
            } catch (Rejected $refusal) {
                self::assertSame([Rejection::StoreUnavailable, 1], [$refusal->reason, $refusal->retryAfter], $call);
                self::assertInstanceOf(DriverFailure::class, $refusal->getPrevious(), $call);
            }
        }
    }

    /** @return array{string, string, string} */
    private function customers(): array
    {
        return [
            $this->manage->create('staff', ['mainPerson' => ['email' => 'a@example.org']])->customer->id,
            $this->manage->create('staff', ['mainPerson' => ['email' => 'b@example.org']])->customer->id,
            $this->manage->create('staff', ['mainPerson' => ['email' => 'c@example.org']])->customer->id,
        ];
    }

    /** @return array{items: list<array{id: string, version: int}>} */
    private function items(string ...$ids): array
    {
        return ['items' => array_map(static fn (string $id): array => ['id' => $id, 'version' => 1], array_values($ids))];
    }

    /** @return array<string, string> status and revision by id */
    private function states(): array
    {
        $states = [];

        foreach ($this->db->fetchAllAssociative('SELECT id, status, revision FROM customer ORDER BY created_at, id') as $row) {
            $states[(string) $row['id']] = $row['status'] . ' ' . $row['revision'];
        }

        return $states;
    }

    /** A real failure of a driver: a statement against a database without the table. */
    private function driverFailure(): DriverFailure
    {
        try {
            DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true])->fetchOne('SELECT 1 FROM customer');
        } catch (DriverFailure $failure) {
            return $failure;
        }

        self::fail('A database without the table must refuse the statement.');
    }
}
