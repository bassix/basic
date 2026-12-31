<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Tests\Support\WorkerDatabase;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * Asks the connection itself which database it uses (#1955). When the workers of ParaTest shared one, most tests would still pass, because
 * each rolls back its transaction, and only a lock error now and then would show it.
 */
final class WorkerConnectionTest extends KernelTestCase
{
    public function testAParallelWorkerUsesTheDatabaseOfItsToken(): void
    {
        $connection = self::getContainer()->get(Connection::class);
        $database = $connection->getDatabasePlatform() instanceof SQLitePlatform
            ? basename($connection->getParams()['path'] ?? ':memory:', '.db')
            : (string) $connection->getDatabase();
        $token = WorkerDatabase::worker(getenv('PARATEST'), getenv('TEST_TOKEN'));

        if ('' === $token) {
            $url = $_SERVER['DATABASE_URL'] ?? '';
            self::assertIsString($url);
            self::assertSame(preg_replace('~^.*/|\?.*$|\.db$~', '', $url), $database, 'Without ParaTest the tests use the database of DATABASE_URL.');

            return;
        }

        self::assertMatchesRegularExpression('/[-_]' . preg_quote($token, '/') . '$/', $database);
    }
}
