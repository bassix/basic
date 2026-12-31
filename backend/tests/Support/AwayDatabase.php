<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver;
use Doctrine\DBAL\Driver\AbstractException;
use Doctrine\DBAL\Driver\API\ExceptionConverter;
use Doctrine\DBAL\Platforms\AbstractPlatform;
use Doctrine\DBAL\ServerVersionProvider;

/** The database of one kernel does not answer any more: every query from now on tries to connect and fails, as with a server that is down. */
final readonly class AwayDatabase implements Driver
{
    private function __construct(private Driver $driver, private AbstractPlatform $platform)
    {
    }

    public static function from(Connection $connection): void
    {
        $platform = $connection->getDatabasePlatform();
        $driver = new \ReflectionProperty(Connection::class, 'driver');
        $driver->setValue($connection, new self($connection->getDriver(), $platform));
        new \ReflectionProperty(Connection::class, '_conn')->setValue($connection, null);
    }

    public function connect(#[\SensitiveParameter] array $params): Driver\Connection
    {
        // Each engine recognises its own: MariaDB the code, PostgreSQL the state, SQLite the text.
        throw new class('SQLSTATE[08006] unable to open database file', '08006', 2002) extends AbstractException {};
    }

    public function getDatabasePlatform(ServerVersionProvider $versionProvider): AbstractPlatform
    {
        return $this->platform;
    }

    public function getExceptionConverter(): ExceptionConverter
    {
        return $this->driver->getExceptionConverter();
    }
}
