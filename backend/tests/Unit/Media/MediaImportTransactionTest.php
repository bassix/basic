<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Infrastructure\GdConversion;
use App\Core\Media\Infrastructure\MediaPipeline;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Tests\Support\FixedClock;
use App\Tests\Support\StorageRecords;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\MessageBusInterface;

#[Group('critical')]
final class MediaImportTransactionTest extends TestCase
{
    public function testImportTakesTheDatabaseWriteLeaseBeforeReadingSoAnotherWriterCannotForceALockUpgrade(): void
    {
        $storage = dirname(__DIR__, 3) . '/var/import-transaction-' . bin2hex(random_bytes(8));
        $files = new Filesystem();
        $files->mkdir($storage . '/private');
        $params = ['driver' => 'pdo_sqlite', 'path' => $storage . '/test.sqlite'];
        $db = DriverManager::getConnection($params);
        $other = DriverManager::getConnection($params);

        try {
            $db->executeStatement('CREATE TABLE competing_writer (id INTEGER PRIMARY KEY, value INTEGER)');
            $db->executeStatement('INSERT INTO competing_writer VALUES (1, 0)');
            self::assertGreaterThan(0, (int) $db->fetchOne('PRAGMA busy_timeout'));
            // Reproduce the old deferred read -> write upgrade failure despite a configured busy timeout.
            $db->beginTransaction();
            $db->fetchOne('SELECT value FROM competing_writer');
            $other->beginTransaction();
            $other->executeStatement('UPDATE competing_writer SET value = 1');

            try {
                $db->executeStatement('UPDATE competing_writer SET value = 2');
                self::fail('The deferred reader unexpectedly upgraded past another writer.');
            } catch (LockWaitTimeoutException) {
                self::assertTrue($db->isTransactionActive());
            } finally {
                $db->rollBack();
                $other->rollBack();
            }
            // The peer is refused promptly in the test; the production connection retains its busy timeout.
            $other->executeStatement('PRAGMA busy_timeout = 1');
            $entities = self::createMock(EntityManagerInterface::class);
            $entities->method('getConnection')->willReturn($db);
            $entities->expects(self::once())->method('wrapInTransaction')->willReturnCallback(static fn (callable $work): mixed => $db->transactional(static fn (): mixed => $work()));
            $transaction = new DoctrineTransaction($entities);
            $site = self::createStub(SiteBrandReader::class);
            $site->method('__invoke')->willReturn(new SiteBrand('Test', 'en', ['en'], null, null, null));
            $bus = self::createMock(MessageBusInterface::class);
            $bus->expects(self::once())->method('dispatch')->willReturnCallback(static function (object $message) use ($db, $other): Envelope {
                $db->fetchOne('SELECT value FROM competing_writer');

                try {
                    $other->executeStatement('UPDATE competing_writer SET value = 3');
                    self::fail('A competing writer entered the import transaction.');
                } catch (LockWaitTimeoutException) {
                    self::assertSame(0, (int) $db->fetchOne('SELECT value FROM competing_writer'));
                }

                return new Envelope($message);
            });
            $pipeline = new MediaPipeline($entities, $bus, new GdConversion(), new MediaWriteLock($storage), $storage, $site, new FixedClock(), StorageRecords::at($entities, $storage), $transaction, new NullLogger(), 0);
            $id = $pipeline->import(dirname(__DIR__, 2) . '/Fixtures/media/polyglot.png');
            self::assertFileExists($storage . '/private/' . $id . '/original.png');
            $other->executeStatement('UPDATE competing_writer SET value = 4');
            self::assertSame(4, (int) $db->fetchOne('SELECT value FROM competing_writer'));
        } finally {
            $db->close();
            $other->close();
            $files->remove($storage);
        }
    }
}
