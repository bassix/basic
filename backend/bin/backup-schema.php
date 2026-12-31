<?php

declare(strict_types=1);

use App\Core\Shared\Infrastructure\Persistence\MigrationMemory;
use Doctrine\Common\EventManager;
use Doctrine\DBAL\DriverManager;
use Doctrine\Migrations\Configuration\Connection\ExistingConnection;
use Doctrine\Migrations\Configuration\Migration\ConfigurationArray;
use Doctrine\Migrations\DependencyFactory;
use Doctrine\Migrations\EventDispatcher;
use Doctrine\Migrations\Events;
use Doctrine\Migrations\MigratorConfiguration;
use Doctrine\Migrations\Version\Direction;
use Symfony\Bridge\Doctrine\Middleware\Debug\DebugDataHolder;
use Symfony\Component\Yaml\Yaml;

require __DIR__ . '/../vendor/autoload.php';

// Only catalogue names enter this process. Never load code or construct SQL from a database value.
$versions = $columns = [];

while (false !== ($line = fgets(STDIN))) {
    $row = json_decode($line, true, 3, JSON_THROW_ON_ERROR);

    if (!is_array($row) || !is_string($row[0] ?? null) || !array_key_exists(1, $row)) {
        exit(1);
    }

    if (null === $row[1] && !isset($versions[$row[0]])) {
        $versions[$row[0]] = true;
    } elseif (is_string($row[1])) {
        $columns[$row[0]][$row[1]] = true;
    } else {
        exit(1);
    }
}

// A completed comparison with a negative answer differs from a broken pipe or failed process.
$incomplete = static function (): never {
    if ('--snapshot' === ($_SERVER['argv'][1] ?? null)) {
        echo "incomplete\n";

        exit(0);
    }

    exit(1);
};

// The earliest supported history must include the migration for mandatory erasure recovery. An earlier or unknown
// history cannot establish readiness. Core and Project each have their own migration sequence.
if (!isset($versions['DoctrineMigrations\Core\Version20261110220000'])) {
    $incomplete();
}

// All three engines share migration versions and logical names. Replay only the recorded
// release in a private, empty SQLite database, including tables managed outside the ORM.
$db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
$config = Yaml::parseFile(__DIR__ . '/../config/packages/doctrine.yaml', Yaml::PARSE_CONSTANT);
$filter = $config['doctrine']['dbal']['schema_filter'];
$db->getConfiguration()->setSchemaAssetsFilter(static fn (string $name): bool => 1 === preg_match($filter, $name));
$root = __DIR__ . '/../migrations/sqlite';
$factory = DependencyFactory::fromConnection(new ConfigurationArray(['migrations_paths' => [
    'DoctrineMigrations\Core'    => $root . '/core',
    'DoctrineMigrations\Project' => $root . '/project',
]]), new ExistingConnection($db));
// This standalone runner needs the same streaming and schema cleanup hooks as the console.
$events = new EventManager();
$events->addEventListener([
    Events::onMigrationsVersionExecuting,
    Events::onMigrationsVersionExecuted,
    Events::onMigrationsVersionSkipped,
], new MigrationMemory(new DebugDataHolder()));
$factory->setService(EventDispatcher::class, new EventDispatcher($db, $events));
$calculator = $factory->getMigrationPlanCalculator();
$selected = [];

foreach ($calculator->getMigrations()->getItems() as $migration) {
    $version = $migration->getVersion();

    // A branch can bring a pending migration older than the last one executed.
    if (isset($versions[(string) $version])) {
        $selected[] = $version;
    }
}

if (count($selected) !== count($versions)) {
    $incomplete();
}

$factory->getMetadataStorage()->ensureInitialized();
$factory->getMigrator()->migrate($calculator->getPlanForVersions($selected, Direction::UP), new MigratorConfiguration());

foreach ($db->fetchAllNumeric("SELECT t.name, c.name FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type = 'table' AND t.name NOT LIKE 'sqlite_%'") as [$table, $column]) {
    if (!isset($columns[$table][$column])) {
        $incomplete();
    }
}
echo "complete\n";
