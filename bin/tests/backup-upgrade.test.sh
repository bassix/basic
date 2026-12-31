#!/bin/bash
# All three v3.10.1 trees had the same migration paths, including out of order merges.
set -eo pipefail
cd "$(dirname "$0")/../../backend"
history=$(cat ../bin/tests/fixtures/v3.10.1-migrations.txt)
test "$(printf '%s\n' "$history" | wc -l)" -eq 123
for engine in mariadb postgresql sqlite; do
  for version in $history; do test -f "migrations/$engine/$version.php"; done
  echo "$engine v3.10.1: all 123 migration files present"
done
# Tooling has PHP without Composer. The SQLite backend job runs this same
# rehearsal after installing Doctrine. Local runs and rollback need it too.
if [ -n "${CI_SCRIPT_PART:-}" ] && [ ! -f vendor/autoload.php ] && [ -z "${ROLLBACK_FIXTURE:-}" ]; then
  echo 'The SQLite backend job checks the catalogues and runs the migrations.'
  exit 0
fi
[ -f vendor/autoload.php ] || { echo 'Install Composer dependencies for the upgrade rehearsal.' >&2; exit 1; }
for engine in mariadb postgresql sqlite; do
  catalogue=$(printf '%s\n' "$history" | ENGINE="$engine" php -r '
    require "vendor/autoload.php";
    $db = Doctrine\DBAL\DriverManager::getConnection(["driver"=>"pdo_sqlite","memory"=>true]);
    $config = Symfony\Component\Yaml\Yaml::parseFile("config/packages/doctrine.yaml", Symfony\Component\Yaml\Yaml::PARSE_CONSTANT);
    $filter = $config["doctrine"]["dbal"]["schema_filter"];
    $db->getConfiguration()->setSchemaAssetsFilter(static fn ($name) => preg_match($filter, $name) === 1);
    $paths = ["DoctrineMigrations\\Core"=>"migrations/sqlite/core","DoctrineMigrations\\Project"=>"migrations/sqlite/project"];
    $factory = Doctrine\Migrations\DependencyFactory::fromConnection(
        new Doctrine\Migrations\Configuration\Migration\ConfigurationArray(["migrations_paths"=>$paths]),
        new Doctrine\Migrations\Configuration\Connection\ExistingConnection($db));
    $events = new Doctrine\Common\EventManager();
    $events->addEventListener(["onMigrationsVersionExecuting","onMigrationsVersionExecuted","onMigrationsVersionSkipped"],
        new App\Core\Shared\Infrastructure\Persistence\MigrationMemory(new Symfony\Bridge\Doctrine\Middleware\Debug\DebugDataHolder()));
    $factory->setService(Doctrine\Migrations\EventDispatcher::class, new Doctrine\Migrations\EventDispatcher($db,$events));
    $factory->getMetadataStorage()->ensureInitialized();
    $versions = [];
    while ($line = fgets(STDIN)) {
        $name = "DoctrineMigrations\\".ucfirst(str_replace("/", "\\", trim($line)));
        $versions[] = new Doctrine\Migrations\Version\Version($name);
        echo json_encode([$name,null]), "\n";
    }
    $plan = $factory->getMigrationPlanCalculator()->getPlanForVersions($versions, Doctrine\Migrations\Version\Direction::UP);
    $factory->getMigrator()->migrate($plan, new Doctrine\Migrations\MigratorConfiguration());
    foreach ($db->fetchAllNumeric("SELECT t.name,c.name FROM sqlite_master t JOIN pragma_table_info(t.name) c") as $row) {
        echo json_encode($row), "\n";
    }
    if ("sqlite" === getenv("ENGINE")) {
        $directory = getenv("ROLLBACK_FIXTURE");
        if ($directory) {
            $db->executeStatement("INSERT INTO module_state(module_id,active,updated_at) VALUES (?,TRUE,CURRENT_TIMESTAMP)", ["newsletter"]);
            $db->executeStatement("VACUUM INTO ?", [$directory."/former.sqlite"]);
        }
        $pending = [];
        foreach ($factory->getMigrationPlanCalculator()->getMigrations()->getItems() as $item) {
            if (!in_array($item->getVersion(), $versions)) {
                $pending[] = $item->getVersion();
            }
        }
        $plan = $factory->getMigrationPlanCalculator()->getPlanForVersions($pending, Doctrine\Migrations\Version\Direction::UP);
        $factory->getMigrator()->migrate($plan, new Doctrine\Migrations\MigratorConfiguration());
        if ($directory) {
            $db->executeStatement("VACUUM INTO ?", [$directory."/site.sqlite"]);
        }
    }')
  result=$(printf '%s\n' "$catalogue" | php bin/backup-schema.php --snapshot)
  echo "$engine v3.10.1: $result"
  test "$result" = complete
  result=$(printf '%s\n' "$catalogue" '["UnknownMigration",null]' | php bin/backup-schema.php --snapshot)
  test "$result" = incomplete
done
