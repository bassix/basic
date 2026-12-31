<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use App\Core\Identity\Domain\SignedInDevice;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CommittedSettings;
use App\Tests\Support\RunsMigrations;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Platforms\SQLitePlatform;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/**
 * R-91-05 on the selected engine (`composer test` SQLite, `composer test:compat` MariaDB and PostgreSQL): an installation
 * that exists before the account entry gets it switched on, and the migrated table is the mapped one, without a default.
 */
#[Group('critical')]
final class SettingsMigrationTest extends KernelTestCase
{
    use CommittedSettings;
    use RunsMigrations {
        migrate as private runMigration;
    }

    private const string SHARE_IMAGE = \DoctrineMigrations\Core\Version20261210200000::class;

    private const string USAGE = 'DoctrineMigrations\\Core\\Version20261201120000';
    private const string COOKIE_NOTICE = 'DoctrineMigrations\\Core\\Version20261201190000';
    private const string COMMENTS = \DoctrineMigrations\Core\Version20261205110000::class;

    private const string REGISTRATION = 'DoctrineMigrations\\Core\\Version20261201003000';

    private const string CUSTOMER_NUMBERS = \DoctrineMigrations\Core\Version20261226160000::class;

    private const string ROTATION_GRACE = \DoctrineMigrations\Core\Version20261127070000::class;

    private const string DEVICE_ENTRY = \DoctrineMigrations\Core\Version20261201150000::class;

    private const string REMEMBERED_DEVICES = 'DoctrineMigrations\\Core\\Version20261127064500';

    private const string HOME_PAGE = 'DoctrineMigrations\Core\Version20261111120000';

    private const string BLOG_VIEW = 'DoctrineMigrations\Core\Version20261108030900';

    private const string ACCOUNT_LINK = 'DoctrineMigrations\Core\Version20261101000100';

    public function testShareImageMigrationPreservesTheRowAndStartsNull(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 50);
        $this->migrate('down', $shared, self::SHARE_IMAGE);

        try {
            $row = $shared->fetchAssociative('SELECT * FROM settings');
            self::assertIsArray($row);
            self::assertArrayNotHasKey('default_share_image', $row);
        } finally {
            $this->migrate('up', $shared, self::SHARE_IMAGE);
        }

        try {
            self::assertNull($shared->fetchOne('SELECT default_share_image FROM settings'));
            self::assertSame('Parallel', $shared->fetchOne('SELECT site_name FROM settings'));
            $shared->executeStatement('UPDATE settings SET default_share_image = ?', ['logo']);
            $this->migrate('down', $shared, self::COMMENTS);
            $this->migrate('up', $shared, self::COMMENTS);
            self::assertSame('logo', $shared->fetchOne('SELECT default_share_image FROM settings'));
        } finally {
            $shared->executeStatement('DELETE FROM settings');
        }
    }

    public function testTheMigratedTableMatchesTheXmlMapping(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $schemaManager = $em->getConnection()->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Settings::class)])->getTable('settings');
        $actual = $schemaManager->introspectTableByUnquotedName('settings');

        self::assertTrue($schemaManager->createComparator()->compareTables($actual, $expected)->isEmpty(), 'The migrated table settings differs from the mapping.');
    }

    public function testUsageMigrationPreservesExistingSettingsAndLeavesConfigurationAsTheStartingValue(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 50);
        $this->migrate('down', $shared, self::USAGE);

        try {
            $this->migrate('up', $shared, self::USAGE);
            $row = $shared->fetchAssociative('SELECT site_name, usage_enabled, usage_retention_days, usage_respect_signals FROM settings');
            self::assertSame([
                'site_name'             => 'Parallel',
                'usage_enabled'         => null,
                'usage_retention_days'  => null,
                'usage_respect_signals' => null,
            ], $row);
        } finally {
            $shared->executeStatement('DELETE FROM settings');
        }
    }

    public function testAnExistingInstallationGetsTheAccountEntrySwitchedOn(): void
    {
        self::bootKernel();
        // Outside the test transaction: the migration changes the table itself, and DDL is not transactional everywhere.
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM settings'), 'The test database holds no committed settings row.');
        $this->commitSettings($shared, 50, accountHeaderLink: false);

        // Rewind the later settings column before exercising the historical SQLite table rebuild.
        // Executed migrations remain immutable; restore the current schema for the tests that follow.
        $this->migrate('down', $shared, self::SHARE_IMAGE);
        $this->migrate('down', $shared, self::COMMENTS);
        $this->migrate('down', $shared, self::COOKIE_NOTICE);
        $this->migrate('down', $shared, self::USAGE);
        $this->migrate('down', $shared, self::REGISTRATION);
        $this->migrate('down', $shared, self::ROTATION_GRACE);
        $this->migrate('down', $shared, self::REMEMBERED_DEVICES);
        $this->migrate('down', $shared, self::HOME_PAGE);
        $this->migrate('down', $shared, self::BLOG_VIEW);

        try {
            $this->migrate('down', $shared);
            $before = $shared->fetchAssociative('SELECT * FROM settings');
            self::assertIsArray($before);
            self::assertArrayNotHasKey('account_header_link', $before);

            $this->migrate('up', $shared);
            self::assertTrue((bool) $shared->fetchOne('SELECT account_header_link FROM settings'));
            self::assertSame('Parallel', $shared->fetchOne('SELECT site_name FROM settings'), 'The row survives.');
        } finally {
            $shared->executeStatement('DELETE FROM settings');
            $this->migrate('up', $shared, self::BLOG_VIEW);
            $this->migrate('up', $shared, self::HOME_PAGE);
            $this->migrate('up', $shared, self::REMEMBERED_DEVICES);
            $this->migrate('up', $shared, self::ROTATION_GRACE);
            $this->migrate('up', $shared, self::DEVICE_ENTRY);
            $this->restoreRegistration($shared);
            $this->migrate('up', $shared, self::USAGE);
            $this->migrate('up', $shared, self::COOKIE_NOTICE);
            $this->migrate('up', $shared, self::COMMENTS);
            $this->migrate('up', $shared, self::SHARE_IMAGE);
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Settings::class)])->getTable('settings');
        $manager = $shared->createSchemaManager();
        $actual = $manager->introspectTableByUnquotedName('settings');
        $difference = $manager->createComparator()->compareTables($actual, $expected);
        self::assertTrue($difference->isEmpty(), 'The historical-migration test must restore the complete current settings schema.');
        $devices = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(SignedInDevice::class)]);
        $actualEntry = $manager->introspectTableByUnquotedName('remember_device')->getColumn('entry');
        $expectedEntry = $devices->getTable('remember_device')->getColumn('entry');
        self::assertSame($expectedEntry->getTypeName(), $actualEntry->getTypeName());
        self::assertSame($expectedEntry->getLength(), $actualEntry->getLength());
        self::assertSame($expectedEntry->getDefault(), $actualEntry->getDefault());
        self::assertSame($expectedEntry->getNotnull(), $actualEntry->getNotnull());
    }

    public function testExistingSettingsGetTheDisabledNoticeAndCookieColumnsRoundTrip(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 50);
        $this->migrate('down', $shared, self::COOKIE_NOTICE);

        try {
            $columns = $shared->createSchemaManager()->introspectTableByUnquotedName('settings')->getColumns();
            self::assertArrayNotHasKey('cookie_notice_enabled', $columns);
            self::assertArrayNotHasKey('cookie_notice_version', $columns);
            self::assertArrayNotHasKey('cookie_notice_texts', $columns);
        } finally {
            $this->migrate('up', $shared, self::COOKIE_NOTICE);
        }

        try {
            self::assertFalse((bool) $shared->fetchOne('SELECT cookie_notice_enabled FROM settings'));
            self::assertSame(1, (int) $shared->fetchOne('SELECT cookie_notice_version FROM settings'));
            self::assertSame([], json_decode((string) $shared->fetchOne('SELECT cookie_notice_texts FROM settings'), true));
            self::assertSame('Parallel', $shared->fetchOne('SELECT site_name FROM settings'));
        } finally {
            $shared->executeStatement('DELETE FROM settings');
        }
    }

    public function testExistingSettingsDefaultToInvitationAndRegistrationColumnsRoundTrip(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 50);
        $this->migrate('down', $shared, self::REGISTRATION);

        try {
            self::assertArrayNotHasKey('registration', $shared->createSchemaManager()->introspectTableByUnquotedName('settings')->getColumns());
            $this->restoreRegistration($shared);
            self::assertSame('invitation', $shared->fetchOne('SELECT registration FROM settings'));
            self::assertSame('Parallel', $shared->fetchOne('SELECT site_name FROM settings'));
        } finally {
            $shared->executeStatement('DELETE FROM settings');
        }
    }

    public function testExistingSettingsReceiveCommentDefaultsAndSurviveRoundTrip(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        $this->commitSettings($shared, 50);
        $this->migrate('down', $shared, self::SHARE_IMAGE);
        $this->migrate('down', $shared, self::COMMENTS);

        try {
            $this->migrate('up', $shared, self::COMMENTS);
            $this->migrate('up', $shared, self::SHARE_IMAGE);
            $row = $shared->fetchAssociative('SELECT * FROM settings');
            self::assertIsArray($row);
            self::assertSame('Parallel', $row['site_name']);
            self::assertTrue((bool) $row['comments_default_open']);
            self::assertFalse((bool) $row['comments_customers_only']);
            self::assertTrue((bool) $row['comments_notify_operator']);
        } finally {
            $shared->executeStatement('DELETE FROM settings');
        }
    }

    /** The rollback and the way back both rebuild app_user on SQLite, which drops the triggers a later migration put there. */
    private function restoreRegistration(Connection $shared): void
    {
        $this->migrate('up', $shared, self::REGISTRATION);

        if ($shared->getDatabasePlatform() instanceof SQLitePlatform) {
            self::assertSame(3, $this->runMigration($shared, self::CUSTOMER_NUMBERS, true, 'CREATE TRIGGER number_legacy_'));
        }
    }

    private function migrate(string $direction, Connection $shared, string $version = self::ACCOUNT_LINK): void
    {
        $this->runMigration($shared, $version, 'up' === $direction);
    }
}
