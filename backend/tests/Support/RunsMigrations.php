<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\Version\Version;
use Psr\Log\NullLogger;

/** One real migration of the selected engine on a connection of the test, without a line in the migration ledger. */
trait RunsMigrations
{
    /** @return int how many statements it ran */
    private function migrate(Connection $db, string $version, bool $up, string $onlyPrefix = ''): int
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        self::assertInstanceOf(DependencyFactory::class, $factory);
        $class = $factory->getMigrationRepository()->getMigration(new Version($version))->getMigration()::class;
        $migration = new $class($db, new NullLogger());
        $schema = $db->createSchemaManager()->introspectSchema();
        $up ? $migration->up($schema) : $migration->down($schema);

        $executed = 0;

        foreach ($migration->getSql() as $query) {
            if (!str_starts_with($query->getStatement(), $onlyPrefix)) {
                continue;
            }
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
            ++$executed;
        }

        return $executed;
    }
}
