<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

#[Group('critical')]
final class CustomerNumberTriggersTest extends KernelTestCase
{
    public function testMigrationsPreserveCustomerNumberTriggers(): void
    {
        $db = self::getContainer()->get(Connection::class);

        $catalog = match (true) {
            $db->getDatabasePlatform() instanceof SQLitePlatform     => "SELECT name, tbl_name FROM sqlite_master WHERE type = 'trigger'",
            $db->getDatabasePlatform() instanceof PostgreSQLPlatform => 'SELECT trigger_name, event_object_table FROM information_schema.triggers WHERE trigger_schema = current_schema()',
            default                                                  => 'SELECT trigger_name, event_object_table FROM information_schema.triggers WHERE trigger_schema = DATABASE()',
        };
        $tables = $db->fetchAllKeyValue($catalog);

        foreach ([
            'number_legacy_insert' => 'app_user',
            'number_legacy_update' => 'app_user',
            'number_legacy_delete' => 'app_user',
            'number_record_insert' => 'customer',
            'number_record_delete' => 'customer',
        ] as $name => $table) {
            self::assertSame($table, $tables[$name] ?? null, 'Recreate ' . $name . ' after rebuilding ' . $table);
        }
    }
}
