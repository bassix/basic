<?php

declare(strict_types=1);

namespace App\Tests\Unit\Customers;

use App\Core\Customers\Infrastructure\Persistence\EraseCustomerData;
use App\Core\Customers\Infrastructure\Persistence\RetainedCustomerData;
use App\Core\Identity\Infrastructure\Persistence\DoctrineCustomerAccountRecords;
use App\Core\Identity\Infrastructure\Persistence\EraseIdentityData;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Messenger\MessageBusInterface;

#[Group('critical')]
final class CustomerRetentionTest extends TestCase
{
    private Connection $db;
    private DoctrineCustomerAccountRecords $records;

    protected function setUp(): void
    {
        $this->db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $this->db->executeStatement('CREATE TABLE app_user (id TEXT, profiles TEXT)');
        $this->db->executeStatement('CREATE TABLE invitation (id TEXT, entry TEXT)');
        $this->records = new DoctrineCustomerAccountRecords($this->db, new EraseIdentityData($this->db, function (string $id): void {
            $this->db->delete('app_user', ['id' => $id]);
        }));
    }

    public function testAnotherModuleCannotEraseAccountsOrInvitations(): void
    {
        $this->db->insert('app_user', ['id' => 'customer', 'profiles' => '["ROLE_CUSTOMER"]']);
        $this->db->insert('invitation', ['id' => 'invite', 'entry' => 'account']);
        $eraser = new EraseCustomerData($this->records);
        $probe = new RetainedCustomerData($this->records);

        self::assertFalse($probe->existsFor('newsletter'));
        self::assertFalse($eraser->erase('newsletter', 'customers', 'customer'));
        self::assertFalse($eraser->erase('newsletter', 'invitations', 'invite'));
        self::assertSame(['customers' => 1, 'invitations' => 1], $probe->counts());
    }

    public function testErasingADeletedCustomerAgainSucceeds(): void
    {
        $this->db->insert('app_user', ['id' => 'customer', 'profiles' => '["ROLE_CUSTOMER"]']);
        $eraser = new EraseCustomerData($this->records);
        self::assertTrue($eraser->erase('customers', 'customers', 'customer'));
        self::assertFalse($this->records->exists());
        self::assertTrue($eraser->erase('customers', 'customers', 'customer'));
    }

    public function testStaffOnlyAccountsAndStaffInvitationsAreNeverTargets(): void
    {
        $this->db->executeStatement("INSERT INTO app_user VALUES ('staff', '[\"ROLE_ADMIN\"]'), ('mixed', '[\"ROLE_ADMIN\",\"ROLE_CUSTOMER\"]'), ('customer', '[\"ROLE_CUSTOMER\"]')");
        $this->db->executeStatement("INSERT INTO invitation VALUES ('staff', 'admin'), ('invite', 'account')");
        $probe = new RetainedCustomerData($this->records);
        self::assertTrue($probe->existsFor('customers'));
        $delete = new ModuleDataDeletion([$probe], [new EraseCustomerData($this->records)], self::createStub(Transaction::class), self::createStub(MessageBusInterface::class), new NullLogger());
        self::assertSame(['customers' => 2, 'invitations' => 1], $delete->counts('customers'));
        self::assertSame(['mixed', 'customer', 'invite'], iterator_to_array($probe->targets(), false));

        $delete(new EraseModuleBatch('customers', 'actor', [['invitations', 'staff'], ['invitations', 'invite']]));
        self::assertSame(['staff'], $this->db->fetchFirstColumn('SELECT id FROM invitation'));
    }
}
