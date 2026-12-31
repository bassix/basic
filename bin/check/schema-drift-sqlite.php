<?php

declare(strict_types=1);

use App\Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Schema\ColumnEditor;
use Doctrine\DBAL\Schema\Table;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\Dotenv\Dotenv;

// An identical proposed rebuild can mean a missing constraint or an introspection limitation. Only ignore the latter.
$backend = \dirname(__DIR__, 2) . '/backend';

require_once $backend . '/vendor/autoload.php';
new Dotenv()->bootEnv($backend . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$registry = $kernel->getContainer()->get('doctrine');

if (!$registry instanceof ManagerRegistry) {
    throw new RuntimeException('Doctrine registry is unavailable for SQLite schema verification.');
}
$connection = $registry->getConnection();
$em = $registry->getManager();

$doctrineReady = $connection instanceof Connection && $em instanceof EntityManagerInterface;

if (!$doctrineReady) {
    throw new RuntimeException('The schema check requires the default Doctrine entity manager.');
}
$manager = $connection->createSchemaManager();
$actual = $manager->introspectSchema();
$expected = new SchemaTool($em)->getSchemaFromMetadata($em->getMetadataFactory()->getAllMetadata());
$verified = [];

foreach (['managed_page_catalog', 'managed_page', 'remember_device'] as $name) {
    $verified[$name] = false;

    $bothTablesExist = $actual->hasTable($name) && $expected->hasTable($name);

    if (!$bothTablesExist) {
        continue;
    }
    $table = sqliteDriftNormalize($connection, $actual->getTable($name), $expected->getTable($name), $name);
    $verified[$name] = $table instanceof Table
        && $manager->createComparator()->compareTables($table, $expected->getTable($name))->isEmpty();
}

function sqliteDriftNormalize(Connection $connection, Table $actual, Table $expected, string $name): ?Table
{
    if ('managed_page_catalog' === $name) {
        if (!$actual->hasColumn('id')) {
            return null;
        }

        return $actual->edit()->modifyColumnByUnquotedName('id', static function (ColumnEditor $column): void {
            $column->setAutoincrement(false);
        })->create();
    }
    $device = 'remember_device' === $name;
    $column = $device ? 'series' : 'owner_id';
    $index = $device ? 'uniq_device_series' : 'uniq_managed_owner';

    if ($actual->hasIndex($index)) {
        return $actual;
    }

    if (!sqliteDriftHasUniqueColumn($connection, $name, $column)) {
        return null;
    }

    return $actual->edit()->addIndex($expected->getIndex($index))->create();
}

function sqliteDriftHasUniqueColumn(Connection $connection, string $table, string $column): bool
{
    $indexes = $connection->fetchAllAssociative('PRAGMA index_list(' . $connection->quote($table) . ')');

    foreach ($indexes as $index) {
        $uniqueConstraint = 1 === (int) $index['unique'] && 'u' === $index['origin'] && \is_string($index['name']);

        if (!$uniqueConstraint) {
            continue;
        }
        $columns = $connection->fetchAllAssociative('PRAGMA index_info(' . $connection->quote($index['name']) . ')');

        if ([$column] === array_column($columns, 'name')) {
            return true;
        }
    }

    return false;
}

return static function (string $statement) use ($verified): bool {
    if (str_contains($statement, 'managed_page_catalog')) {
        return $verified['managed_page_catalog'];
    }

    return str_contains($statement, 'remember_device')
        ? $verified['remember_device']
        : $verified['managed_page'];
};
