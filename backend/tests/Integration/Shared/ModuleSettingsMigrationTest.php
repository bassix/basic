<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\ModuleSettings;
use App\Tests\Support\CommittedSettings;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\Migrations\Version\Version;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class ModuleSettingsMigrationTest extends KernelTestCase
{
    use CommittedSettings;

    #[TestWith([false])]
    #[TestWith([true])]
    public function testEveryKeyIsCopiedOnceRegardlessOfActivation(bool $changed): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->commitSettings($db, 50, accountHeaderLink: !$changed);
        $values = [
            'contact_confirmation'     => $changed,
            'contact_notify_operator'  => !$changed,
            'contact_retention_days'   => $changed ? 1 : 365,
            'comments_default_open'    => !$changed,
            'comments_customers_only'  => $changed,
            'comments_notify_operator' => !$changed,
            'blog_view'                => $changed ? 'list' : 'grid',
            'registration'             => $changed ? 'off' : 'invitation',
            'usage_retention_days'     => $changed ? 3650 : 400,
            'usage_respect_signals'    => !$changed,
        ];
        $db->update('settings', $values, ['id' => 1], array_map(static fn (bool|int|string $v): string => is_bool($v) ? Types::BOOLEAN : (is_int($v) ? Types::INTEGER : Types::STRING), $values));
        $before = $db->fetchAssociative('SELECT * FROM settings');
        $this->copy($db);
        $this->copy($db);
        self::assertSame($before, $db->fetchAssociative('SELECT * FROM settings'));
        $actual = [];

        foreach ($db->fetchAllAssociative('SELECT * FROM module_settings') as $row) {
            self::assertSame(1, (int) $row['version']);
            $actual[$row['module'] . '.' . $row['setting_key']] = json_decode($row['setting_value'], true, 4, JSON_THROW_ON_ERROR);
        }
        ksort($actual);
        self::assertSame([
            'blog.view'                        => $values['blog_view'],
            'comments.customersOnly'           => $changed,
            'comments.defaultOpen'             => !$changed,
            'comments.notifyOperator'          => !$changed,
            'contact.confirmation'             => $changed,
            'contact.notifyOperator'           => !$changed,
            'contact.retentionDays'            => $values['contact_retention_days'],
            'customers.accountHeaderLink'      => !$changed,
            'customers.registration'           => $values['registration'],
            'statistics.respectPrivacySignals' => !$changed,
            'statistics.retentionDays'         => $values['usage_retention_days'],
        ], $actual);
        $db->executeStatement("UPDATE module_settings SET version = 2 WHERE module = 'blog'");
        $this->copy($db);
        self::assertSame(2, (int) $db->fetchOne("SELECT version FROM module_settings WHERE module = 'blog'"));
    }

    public function testRollbackCannotDiscardPreferences(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->commitSettings($db, 50);
        $this->copy($db);
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261217120000::class))->getMigration()::class;
        $migration = new $class($db, new Logger('migration'));
        $this->expectException(\Doctrine\Migrations\Exception\IrreversibleMigration::class);
        $migration->down($db->createSchemaManager()->introspectSchema());
    }

    public function testExcessiveRetentionIsCappedForBothModules(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->commitSettings($db, 50);
        $db->update('settings', ['contact_retention_days' => 5000, 'usage_retention_days' => 3651], ['id' => 1]);
        $before = $db->fetchAssociative('SELECT * FROM settings');

        for ($run = 0; $run < 2; ++$run) {
            $log = $this->copy($db);
            self::assertCount(2, $log->getRecords());
            self::assertTrue($log->hasWarningThatContains('contact.retentionDays = 5000 to 3650'));
            self::assertTrue($log->hasWarningThatContains('statistics.retentionDays = 3651 to 3650'));
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM settings'));
            self::assertSame(['contact' => 3650, 'statistics' => 3650], array_map(
                static fn (string $json): mixed => json_decode($json, true, 4, JSON_THROW_ON_ERROR),
                $db->fetchAllKeyValue("SELECT module, setting_value FROM module_settings WHERE setting_key = 'retentionDays' ORDER BY module"),
            ));
        }
    }

    #[TestWith([0])]
    #[TestWith([-1])]
    public function testBadValuesAreReportedAndOriginalsSurvive(int $days): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->commitSettings($db, 50);
        $db->update('settings', ['contact_retention_days' => $days, 'blog_view' => 'other', 'registration' => 'bogus'], ['id' => 1]);
        $before = $db->fetchAssociative('SELECT * FROM settings');

        for ($run = 0; $run < 2; ++$run) {
            $log = $this->copy($db);
            self::assertCount(3, $log->getRecords());
            self::assertTrue($log->hasWarningThatContains("contact.retentionDays = $days"));
            self::assertTrue($log->hasWarningThatContains('blog.view = "other"'));
            self::assertTrue($log->hasWarningThatContains('customers.registration = "bogus"'));
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM settings'));
            self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM module_settings WHERE setting_key IN ('retentionDays', 'view', 'registration') OR module = 'statistics'"));
            $store = self::getContainer()->get(ModuleSettings::class);
            self::assertSame(365, $store->read('contact')['retentionDays']);
            self::assertSame('grid', $store->read('blog')['view']);
            self::assertSame('invitation', $store->read('customers')['registration']);
        }
    }

    public function testNonNumericStatisticsRetentionUsesInstallationConfiguration(): void
    {
        $db = self::getContainer()->get(Connection::class);
        $this->commitSettings($db, 50);
        // Server integer columns reject malformed input before the migration can read it.
        $source = $db;

        if ($db->getDatabasePlatform() instanceof \Doctrine\DBAL\Platforms\SQLitePlatform) {
            $db->update('settings', ['usage_retention_days' => 'bad'], ['id' => 1]);
        } else {
            $source = self::createStub(Connection::class);
            $source->method('createSchemaManager')->willReturn($db->createSchemaManager());
            $source->method('getDatabasePlatform')->willReturn($db->getDatabasePlatform());
            $source->method('fetchAssociative')->willReturn(['usage_retention_days' => 'bad'] + $db->fetchAssociative('SELECT * FROM settings'));
        }
        $before = $db->fetchAssociative('SELECT * FROM settings');

        for ($run = 0; $run < 2; ++$run) {
            $log = $this->copy($db, $source);
            self::assertCount(1, $log->getRecords());
            self::assertTrue($log->hasWarningThatContains('statistics.retentionDays = "bad"'));
            self::assertSame($before, $db->fetchAssociative('SELECT * FROM settings'));
            self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM module_settings WHERE module = 'statistics'"));
            self::assertSame(self::getContainer()->getParameter('app.insights.retention_days'), self::getContainer()->get(ModuleSettings::class)->read('statistics')['retentionDays']);
        }
    }

    private function copy(Connection $db, ?Connection $source = null): TestHandler
    {
        $factory = self::getContainer()->get('doctrine.migrations.dependency_factory');
        $class = $factory->getMigrationRepository()->getMigration(new Version(\DoctrineMigrations\Core\Version20261217120000::class))->getMigration()::class;
        $log = new TestHandler();
        $migration = new $class($source ?? $db, new Logger('migration', [$log]));
        $migration->up($db->createSchemaManager()->introspectSchema());

        foreach ($migration->getSql() as $query) {
            $db->executeStatement($query->getStatement(), $query->getParameters(), $query->getTypes());
        }

        return $log;
    }
}
