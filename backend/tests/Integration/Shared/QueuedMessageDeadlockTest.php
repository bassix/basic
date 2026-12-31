<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Infrastructure\Persistence\Contention;
use App\Core\Shared\Infrastructure\Persistence\DoctrineTransaction;
use App\Tests\Support\DeadlockingConnection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Exception\RetryableException;
use Doctrine\ORM\EntityManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\Connection as Queue;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\DoctrineSender;
use Symfony\Component\Messenger\Envelope;
use Symfony\Component\Messenger\Exception\TransportException;
use Symfony\Component\Messenger\Transport\Serialization\PhpSerializer;

/**
 * A deadlock at the insert of a message into the queue, inside a transaction (#3082). Every mail that a request plans
 * takes this way. Messenger's Doctrine transport opens a level for the insert and rolls it back in a `catch`, so where
 * the database has ended the whole transaction (MariaDB), the deadlock is lost: what the work throws is the failed
 * rollback to the savepoint, inside a TransportException.
 *
 * Here the transport and the port are the real ones, on a database file of this test; the connection ends the
 * transaction at the insert the way MariaDB does to the victim. HiddenDeadlockTest has the real deadlock on MariaDB
 * and PostgreSQL.
 */
#[Group('critical')]
final class QueuedMessageDeadlockTest extends KernelTestCase
{
    private string $file;

    protected function setUp(): void
    {
        self::bootKernel();
        $this->file = (string) tempnam(sys_get_temp_dir(), 'queued-3082-');
    }

    protected function tearDown(): void
    {
        unlink($this->file);
        parent::tearDown();
    }

    public function testItIsReadAsContentionNothingIsWrittenAndTheConnectionWorksOn(): void
    {
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'path' => $this->file, 'wrapperClass' => DeadlockingConnection::class]);
        self::assertInstanceOf(DeadlockingConnection::class, $connection);
        $connection->executeStatement('CREATE TABLE written (id INTEGER)');
        $queue = new Queue(['table_name' => 'messenger_messages', 'queue_name' => 'default', 'auto_setup' => false] + Queue::buildConfiguration('doctrine://default'), $connection);
        $queue->setup();
        $sender = new DoctrineSender($queue, new PhpSerializer());
        $configuration = self::getContainer()->get(EntityManagerInterface::class)->getConfiguration();
        $failure = null;
        $connection->strikeAt('INSERT INTO messenger_messages', endsTheTransaction: true);

        try {
            new DoctrineTransaction(new EntityManager($connection, $configuration))->run(static function () use ($connection, $sender): void {
                $connection->insert('written', ['id' => 1]);
                $sender->send(new Envelope(new \stdClass()));
            });
        } catch (TransportException $failure) {
        }

        self::assertInstanceOf(TransportException::class, $failure, 'The send fails with the failed rollback of its level.');
        self::assertStringContainsString('DOCTRINE_2', $failure->getMessage());
        self::assertSame([], $this->retryable($failure), 'The deadlock itself is not in the chain: the transport dropped it.');
        self::assertTrue(Contention::in($failure), 'Who asks is told to come back.');
        self::assertSame(0, $connection->getTransactionNestingLevel(), 'Doctrine counts no transaction any more.');
        self::assertSame(['written' => 0, 'queued' => 0], $this->rows($connection), 'Nothing of the work is written.');

        // The next piece of work, on the same connection with a new entity manager, as after the reset of a worker.
        new DoctrineTransaction(new EntityManager($connection, $configuration))->run(static function () use ($connection, $sender): void {
            $connection->insert('written', ['id' => 2]);
            $sender->send(new Envelope(new \stdClass()));
        });

        self::assertSame(['written' => 1, 'queued' => 1], $this->rows($connection));
    }

    /** @return list<\Throwable> */
    private function retryable(\Throwable $failure): array
    {
        $found = [];

        for ($link = $failure; $link instanceof \Throwable; $link = $link->getPrevious()) {
            if ($link instanceof RetryableException) {
                $found[] = $link;
            }
        }

        return $found;
    }

    /** @return array{written: int, queued: int} */
    private function rows(DeadlockingConnection $connection): array
    {
        return [
            'written' => (int) $connection->fetchOne('SELECT COUNT(*) FROM written'),
            'queued'  => (int) $connection->fetchOne('SELECT COUNT(*) FROM messenger_messages'),
        ];
    }
}
