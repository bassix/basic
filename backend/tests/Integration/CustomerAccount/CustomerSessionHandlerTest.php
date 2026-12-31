<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Infrastructure\Session\CustomerSessionHandler;
use App\Core\Identity\Infrastructure\Session\StaffSessionHandler;
use App\Core\Shared\Infrastructure\Session\LateWriteSessionHandler;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Plan 31, R-31-16 and R-31-17: the customer handler keeps the late-write protection of the staff handler, and each
 * handler reads, writes and destroys rows of its own table only, also for the same session id.
 */
#[Group('critical')]
final class CustomerSessionHandlerTest extends KernelTestCase
{
    private const string ID = 'a3c2a1b0e9d8c7b6a5f4e3d2c1b0a9f8';

    public function testALateWriteOfARequestThatStartedBeforeTheLogoutRestoresNothing(): void
    {
        [$request, $logout] = [$this->customer(), $this->customer()];
        $request->write(self::ID, 'token-at-login');

        self::assertSame('token-at-login', $this->open($request)->read(self::ID));
        $this->open($logout)->read(self::ID);
        $logout->destroy(self::ID);
        $request->write(self::ID, 'token-with-new-metadata');

        self::assertSame(0, $this->rows('customer_session'), 'The destroyed session stays destroyed.');
    }

    public function testASessionThatStillExistsIsUpdatedAndANewOneIsInserted(): void
    {
        $handler = $this->customer();
        $handler->write(self::ID, 'first');
        $this->open($handler)->read(self::ID);
        $handler->write(self::ID, 'second');

        self::assertSame('second', $this->customer()->read(self::ID));
        self::assertSame(1, $this->rows('customer_session'));
    }

    public function testOneIdInBothTablesIsTwoSessionsThatNeverTouchEachOther(): void
    {
        [$staff, $customer] = [$this->staff(), $this->customer()];
        $staff->write(self::ID, 'staff-data');
        self::assertSame('', $this->customer()->read(self::ID), 'A staff id is unknown to the customer table.');
        self::assertFalse($this->customer()->validateId(self::ID));
        $customer->write(self::ID, 'customer-data');
        self::assertTrue($this->customer()->validateId(self::ID));
        $before = $this->staffRow();

        self::assertSame('customer-data', $this->open($customer)->read(self::ID));
        $customer->write(self::ID, 'customer-data-2');
        $customer->updateTimestamp(self::ID, 'customer-data-2');
        $customer->destroy(self::ID);
        $customer->gc(0);

        self::assertSame(0, $this->rows('customer_session'));
        self::assertSame('staff-data', $this->staff()->read(self::ID));
        self::assertSame($before, $this->staffRow(), 'The staff row is unchanged in data, time and existence.');

        $customer->write(self::ID, 'customer-again');
        $this->open($staff)->read(self::ID);
        $staff->destroy(self::ID);
        self::assertSame([0, 1], [$this->rows('app_session'), $this->rows('customer_session')], 'The reverse holds as well.');
        self::assertSame('customer-again', $this->customer()->read(self::ID));
    }

    public function testATableNameIsNeverTakenFromOutside(): void
    {
        self::bootKernel();
        $pdo = self::getContainer()->get(Connection::class)->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $pdo);
        $this->expectException(\InvalidArgumentException::class);

        new class($pdo, 60, 'customer_session; DROP TABLE app_session') extends LateWriteSessionHandler {
        };
    }

    /** A second handler instance stands for a second PHP process: only the database is shared. */
    private function customer(): CustomerSessionHandler
    {
        return $this->open(new CustomerSessionHandler($this->pdo(), 43200));
    }

    private function staff(): StaffSessionHandler
    {
        return $this->open(new StaffSessionHandler($this->pdo(), 43200));
    }

    private function pdo(): \PDO
    {
        self::bootKernel();
        $pdo = self::getContainer()->get(Connection::class)->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $pdo);

        return $pdo;
    }

    /**
     * @template T of LateWriteSessionHandler
     *
     * @param T $handler
     *
     * @return T
     */
    private function open(LateWriteSessionHandler $handler): LateWriteSessionHandler
    {
        $handler->open('', 'bx_customer');

        return $handler;
    }

    /**
     * The staff row with its data as a string: PostgreSQL hands a BLOB over as a stream, and two streams never compare.
     *
     * @return array{data: string, lifetime: int, time: int}
     */
    private function staffRow(): array
    {
        $row = self::getContainer()->get(Connection::class)->fetchAssociative('SELECT sess_data, sess_lifetime, sess_time FROM app_session WHERE sess_id = ?', [self::ID]);
        self::assertIsArray($row);
        $data = \is_resource($row['sess_data']) ? stream_get_contents($row['sess_data']) : $row['sess_data'];

        return ['data' => (string) $data, 'lifetime' => (int) $row['sess_lifetime'], 'time' => (int) $row['sess_time']];
    }

    private function rows(string $table): int
    {
        return (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM ' . $table . ' WHERE sess_id = ?', [self::ID]);
    }
}
