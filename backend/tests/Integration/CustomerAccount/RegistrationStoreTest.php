<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\CustomerAccount\Application\Registration;
use App\Core\CustomerAccount\Application\RegistrationMoved;
use App\Core\CustomerAccount\Application\Registrations;
use App\Core\Identity\Application\Area\IssuedLink;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\Migrations\Version\Version;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** The table `customer_registration` as the last guard behind the locks, on each engine (#2512; plan 31, 4.1). */
#[Group('critical')]
final class RegistrationStoreTest extends KernelTestCase
{
    /** One pending registration per address, compared byte for byte; any number that ended. */
    public function testTheDatabaseHoldsOnePendingRegistrationPerAddress(): void
    {
        self::bootKernel();
        $store = self::getContainer()->get(Registrations::class);
        $first = $this->registration('jose@example.org');
        $store->store($first, null);
        $store->store($this->registration('josé@example.org'), null);
        $store->store($first->trashed(), $first);
        $store->store($second = $this->registration('jose@example.org'), null);
        $store->store($second->expired(), $second);
        $store->store($third = $this->registration('jose@example.org'), null);
        self::assertEquals([$third->id, 3], [$store->byTokenHash((string) $third->tokenHash)?->id, \count($store->ofAddress('jose@example.org'))]);

        $this->expectException(RegistrationMoved::class);
        $store->store($this->registration('jose@example.org'), null);
    }

    public function testAStaleGenerationWritesAndRemovesNothing(): void
    {
        self::bootKernel();
        $store = self::getContainer()->get(Registrations::class);
        $before = $this->registration('stale@example.org');
        $store->store($before, null);
        $store->store($after = $before->trashed(), $before);

        foreach ([static fn () => $store->store($before->expired(), $before), static fn () => $store->store($before, null), static fn () => $store->remove($before)] as $write) {
            try {
                $write();
                self::fail('A stale generation must be refused.');
            } catch (RegistrationMoved) {
                self::assertEquals($after, $store->find($before->id));
            }
        }
        $store->remove($after);
        self::assertNull($store->find($before->id));
    }

    public function testAMigrationBackRefusesATableWithRows(): void
    {
        self::bootKernel();
        $db = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $db->beginTransaction();

        try {
            $db->insert('customer_registration', ['id' => 'one', 'email' => 'one@example.org', 'locale' => 'en', 'status' => 'expired', 'pending_since' => '2031-03-01 10:00:00', 'created_at' => '2031-03-01 10:00:00']);
            $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
            self::assertInstanceOf(DependencyFactory::class, $factory);
            $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261225160000::class))->getMigration()::class;
            $migration = new $class($db, new NullLogger());
            $this->expectException(AbortMigration::class);
            $migration->down($db->createSchemaManager()->introspectSchema());
        } finally {
            $db->rollBack();
            $db->close();
        }
    }

    private function registration(string $email): Registration
    {
        $id = Uuid::v7()->toRfc4122();
        $now = new \DateTimeImmutable('2031-03-04 10:00:00');

        return Registration::started($id, ['address' => $email, 'firstName' => null, 'lastName' => null, 'locale' => 'en'], new IssuedLink('record', 'raw', hash('sha256', $id), $now->modify('+2 days')), $now);
    }
}
