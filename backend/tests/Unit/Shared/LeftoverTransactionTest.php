<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Persistence\LeftoverTransaction;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** A connection that still counts a transaction after a failure is given up, on the driver's side too (#3082). */
#[Group('critical')]
final class LeftoverTransactionTest extends TestCase
{
    public function testATransactionThatIsReallyStillOpenEndsOnTheConnectionOfTheDriverToo(): void
    {
        $connection = $this->database();
        $connection->beginTransaction();
        $connection->beginTransaction();
        $connection->insert('written', ['id' => 1]);
        // As the session store of a request does: it holds the connection of the driver itself.
        $held = $connection->getNativeConnection();
        self::assertInstanceOf(\PDO::class, $held);
        self::assertTrue($held->inTransaction());

        LeftoverTransaction::end($connection);

        self::assertFalse($held->inTransaction(), 'Nothing stays open, with its locks, on a connection that somebody else still holds.');
        $rows = $held->query('SELECT COUNT(*) FROM written');
        self::assertInstanceOf(\PDOStatement::class, $rows);
        self::assertSame(0, $rows->fetchColumn(), 'What the leftover transaction wrote is rolled back.');
        self::assertSame(0, $connection->getTransactionNestingLevel());
        self::assertFalse($connection->isConnected(), 'The next statement opens a new connection.');
    }

    public function testAConnectionThatCountsNoTransactionStaysAsItIs(): void
    {
        $connection = $this->database();

        LeftoverTransaction::end($connection);

        self::assertTrue($connection->isConnected());
    }

    private function database(): Connection
    {
        $connection = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $connection->executeStatement('CREATE TABLE written (id INTEGER)');

        return $connection;
    }
}
