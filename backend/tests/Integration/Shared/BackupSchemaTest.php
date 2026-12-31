<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Tests\Support\AllTables;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class BackupSchemaTest extends KernelTestCase
{
    use AllTables;

    public function testTheMigratedEngineSuppliesTheReleaseSchemaIncludingUnmappedTables(): void
    {
        $manager = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $manager);
        $db = $manager->getConnection();
        $rows = [];

        foreach ($db->fetchFirstColumn('SELECT version FROM doctrine_migration_versions') as $version) {
            $rows[] = json_encode([$version, null], JSON_THROW_ON_ERROR);
        }

        $schema = $db->createSchemaManager();

        foreach (self::allTables($db) as $table) {
            if ('' === $table) {
                self::fail('The catalogue returned an empty table name.');
            }

            foreach ($schema->introspectTableColumnsByUnquotedName($table) as $column) {
                $name = $column->getObjectName()->getIdentifier()->getValue();
                $rows[$table . '.' . $name] = json_encode([$table, $name], JSON_THROW_ON_ERROR);
            }
        }

        $probe = new Process([PHP_BINARY, 'bin/backup-schema.php'], dirname(__DIR__, 3));
        $probe->setInput(implode("\n", $rows));
        self::assertSame(0, $probe->run(), $probe->getErrorOutput());
        self::assertSame("complete\n", $probe->getOutput());

        foreach (['app_session.sess_data', 'mail_content_erasure.relative_path', 'settings.default_locale'] as $missing) {
            $probe->setInput(implode("\n", array_diff_key($rows, [$missing => true])));
            self::assertSame(1, $probe->run(), $missing);
            self::assertSame('', $probe->getOutput());
        }
    }
}
