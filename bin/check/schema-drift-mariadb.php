<?php

declare(strict_types=1);

use App\Core\Shared\Infrastructure\Persistence\MariaDbCollationException;
use App\Kernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Platforms\MariaDBPlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Doctrine\Persistence\ManagerRegistry;
use Symfony\Component\Dotenv\Dotenv;

// CHANGE includes only the target declaration. Read the live definition before allowing either collation exception.
$backend = \dirname(__DIR__, 2) . '/backend';

require_once $backend . '/vendor/autoload.php';
new Dotenv()->bootEnv($backend . '/.env');
$kernel = new Kernel('test', true);
$kernel->boot();
$registry = $kernel->getContainer()->get('doctrine');

if (!$registry instanceof ManagerRegistry) {
    throw new RuntimeException('Doctrine registry is unavailable for MariaDB schema verification.');
}
$connection = $registry->getConnection();
$em = $registry->getManager();

if (!$connection instanceof Connection || !$em instanceof EntityManagerInterface
    || !$connection->getDatabasePlatform() instanceof MariaDBPlatform) {
    throw new RuntimeException('The MariaDB schema exceptions require a MariaDB entity manager.');
}
$expected = new SchemaTool($em)->getSchemaFromMetadata($em->getMetadataFactory()->getAllMetadata());
$verified = [];

foreach (['app_user' => 'email', 'media_folder' => 'name_lower'] as $table => $column) {
    $actual = $connection->fetchAssociative(
        'SELECT DATA_TYPE, COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE, COLUMN_DEFAULT, '
        . 'CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, COLUMN_COMMENT FROM information_schema.COLUMNS '
        . 'WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [$table, $column],
        [ParameterType::STRING, ParameterType::STRING],
    );
    $verified[$table] = false !== $actual
        && $expected->hasTable($table)
        && $expected->getTable($table)->hasColumn($column)
        && MariaDbCollationException::matches($expected->getTable($table)->getColumn($column), $actual);
}

return static fn (string $statement): bool => str_contains($statement, 'ALTER TABLE app_user ')
    ? $verified['app_user'] : $verified['media_folder'];
