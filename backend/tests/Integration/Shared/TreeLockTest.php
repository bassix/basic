<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Infrastructure\Persistence\DbalTreeStore;
use DAMA\DoctrineTestBundle\PHPUnit\SkipDatabaseRollback;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\DoctrineDbalStore;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('serial')]
final class TreeLockTest extends KernelTestCase
{
    #[SkipDatabaseRollback]
    public function testIndependentDatabaseLockConnectionsAndWholeConsumerLifetime(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $a = DriverManager::getConnection($db->getParams());
        $b = DriverManager::getConnection($db->getParams());
        $factoryA = new LockFactory(new DoctrineDbalStore($a, gcProbability: 0));
        $factoryB = new LockFactory(new DoctrineDbalStore($b, gcProbability: 0));
        $key = 'test:lock:' . bin2hex(random_bytes(8));
        $name = 'tree:' . $key;
        $leaseA = $factoryA->createLock($name, 900);
        $leaseB = $factoryB->createLock($name, 900);
        $other = $factoryB->createLock($name . ':other', 900);

        try {
            self::assertTrue($leaseA->acquire());
            self::assertFalse($leaseB->acquire(), 'A separate connection cannot take the same tree lease.');
            self::assertTrue($other->acquire(), 'Different keys do not share the lease.');
            $other->release();
            $leaseA->release();
            $trees = new Trees(new DbalTreeStore($em, self::getContainer()->get(Transaction::class), $factoryA));
            $trees->run($key, static function () use ($trees, $key, $b, $name): void {
                self::assertSame(1, (int) $b->fetchOne('SELECT COUNT(*) FROM lock_keys WHERE key_id = ?', [$name]));
                $trees->insertChild($key, '00000000-0000-4000-8000-000000000001');
                self::assertSame(1, (int) $b->fetchOne('SELECT COUNT(*) FROM lock_keys WHERE key_id = ?', [$name]));
            });
            self::assertSame(0, (int) $b->fetchOne('SELECT COUNT(*) FROM lock_keys WHERE key_id = ?', [$name]));
            self::assertTrue($leaseB->acquire(), 'Lease is released after commit.');
            $leaseB->release();

            try {
                $trees->run($key, static function () use ($trees, $key): never {
                    $trees->insertChild($key, '00000000-0000-4000-8000-000000000002');

                    throw new \DomainException('Synthetic consumer failure.');
                });
            } catch (\DomainException) {
                self::assertSame(1, (int) $b->fetchOne('SELECT COUNT(*) FROM tree_node WHERE tree_key = ?', [$key]));
            }
            self::assertTrue($leaseB->acquire(), 'Lease is released after rollback.');
            $leaseB->release();
        } finally {
            $leaseA->release();
            $leaseB->release();
            $other->release();
            $db->delete('tree_node', ['tree_key' => $key]);
            $db->delete('tree_key', ['tree_key' => $key]);
            $a->close();
            $b->close();
        }
    }

    public function testContentionStopsAfterTheAcquisitionBudgetWithoutWriting(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $factory = new LockFactory(new InMemoryStore());
        $lease = $factory->createLock('tree:test:busy', 900);
        self::assertTrue($lease->acquire());
        $store = new DbalTreeStore($em, self::getContainer()->get(Transaction::class), $factory);
        $start = hrtime(true);

        try {
            new Trees($store)->insertChild('test:busy', '00000000-0000-4000-8000-000000000001');
            self::fail('The busy tree must not be written.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::StoreUnavailable, $error->reason);
            self::assertSame(1, $error->retryAfter);
            self::assertGreaterThanOrEqual(5, (hrtime(true) - $start) / 1_000_000_000);
            self::assertSame(0, (int) $em->getConnection()->fetchOne('SELECT COUNT(*) FROM tree_key WHERE tree_key = ?', ['test:busy']));
        } finally {
            $lease->release();
        }
    }
}
