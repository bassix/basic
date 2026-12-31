<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Infrastructure\Persistence\EraseRegistrations;
use App\Core\CustomerAccount\Infrastructure\Persistence\RetainedRegistrations;
use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Shared\Application\EraseModuleBatch;
use App\Core\Shared\Application\ModuleDataDeletion;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModulePrivacy;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Module\ModuleRegistry;
use App\Tests\Support\AccountErasureRecorder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerRegistrations;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * "Delete module data" and the privacy probe know the registrations nobody confirmed, whatever their state and whatever
 * the module does (#2512; INV-10, R-31-99): this test runs on the default kernel, where it is not even available.
 */
#[Group('critical')]
final class RegistrationRetentionTest extends KernelTestCase
{
    use CustomerAccounts;
    use CustomerRegistrations;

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

    public function testRegistrationsInEveryStateCountAsDataOfTheCustomerArea(): void
    {
        $privacy = self::getContainer()->get(ModulePrivacy::class);
        self::assertFalse($privacy->hasStoredData(ModuleRegistry::CUSTOMER_ACCOUNT));
        $ids = $this->oneOfEach();
        self::assertTrue($privacy->hasStoredData(ModuleRegistry::CUSTOMER_ACCOUNT));
        self::assertFalse($privacy->hasStoredData(ModuleRegistry::CUSTOMERS), 'A registration is no customer.');
        self::assertSame(['registrations' => 3], self::getContainer()->get(ModuleDataDeletion::class)->counts(ModuleRegistry::CUSTOMER_ACCOUNT));
        $targets = [];

        foreach (self::getContainer()->get(RetainedRegistrations::class)->targets() as $type => $id) {
            $targets[] = [$type, $id];
        }
        sort($ids);
        self::assertSame(array_map(static fn (string $id): array => ['registrations', $id], $ids), $targets);
    }

    public function testADeletionBatchErasesEveryStateWithItsMailsAfterTheLedgerEntry(): void
    {
        $ids = $this->oneOfEach();
        $kept = self::registrationOf('kept@example.org');

        foreach ([$ids[0], $kept] as $n => $owner) {
            $this->db->insert('mail_intent', ['id' => '01890000-0000-7000-8000-0000000eed0' . $n, 'occasion' => 'account-confirm', 'record_id' => '01890000-0000-7000-8000-0000000eec0' . $n, 'role' => 'recipient', 'address' => 'mail' . $n . '@example.org', 'status' => 'queued', 'attempts' => 0, 'takeovers' => 0, 'account_owner_id' => $owner, 'created_at' => '2031-03-04 09:00:00']);
        }
        $eraser = self::getContainer()->get(EraseRegistrations::class);
        self::assertFalse($eraser->erase(ModuleRegistry::CUSTOMERS, 'registrations', $ids[0]), 'Another module never erases registrations.');
        self::assertFalse($eraser->erase(ModuleRegistry::CUSTOMER_ACCOUNT, 'people', $ids[0]));

        $batch = new EraseModuleBatch(ModuleRegistry::CUSTOMER_ACCOUNT, 'operator', array_map(static fn (string $id): array => ['registrations', $id], $ids));
        $deletion = self::getContainer()->get(ModuleDataDeletion::class);
        $deletion($batch);
        self::assertSame([$kept], $this->db->fetchFirstColumn('SELECT id FROM customer_registration'));
        $addresses = $this->db->fetchFirstColumn('SELECT address FROM mail_intent ORDER BY id');
        self::assertStringStartsWith('anonymized:', (string) $addresses[0]);
        self::assertSame('mail1@example.org', $addresses[1]);
        self::assertSame($ids, $this->ledger->recorded);

        $deletion($batch);
        self::assertSame($ids, $this->ledger->recorded, 'A retried batch finds nothing left to do.');
    }

    public function testAFailedLedgerAppendStopsTheBatchBeforeAnyRowIsRemoved(): void
    {
        $ids = $this->oneOfEach();
        $this->ledger->fail = true;

        try {
            self::getContainer()->get(ModuleDataDeletion::class)(new EraseModuleBatch(ModuleRegistry::CUSTOMER_ACCOUNT, 'operator', [['registrations', $ids[0]]]));
            self::fail('A failed ledger append stops the batch.');
        } catch (Rejected|\RuntimeException) {
            self::assertSame(3, (int) $this->db->fetchOne('SELECT COUNT(*) FROM customer_registration'));
        }
    }

    /** @return list<string> */
    private function oneOfEach(): array
    {
        return [self::registrationOf('waits@example.org'), self::registrationOf('ended@example.org', 'expired', generation: 2), self::registrationOf('trash@example.org', 'trash', generation: 2)];
    }
}
