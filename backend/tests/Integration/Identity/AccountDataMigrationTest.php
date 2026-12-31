<?php

declare(strict_types=1);

namespace App\Tests\Integration\Identity;

use App\Core\Identity\Domain\ResetMailRecord;
use App\Core\Identity\Domain\SignedInDevice;
use App\Core\Mail\Domain\MailIntent;
use App\Tests\Support\CustomerNumberRegister;
use App\Tests\Support\RunsMigrations;
use App\Tests\Support\StreamContents;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Schema\Index\IndexedColumn;
use Doctrine\DBAL\Schema\Index\IndexType;
use Doctrine\DBAL\Schema\Name\OptionallyQualifiedName;
use Doctrine\Migrations\Exception\AbortMigration;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use DoctrineMigrations\Core\Version20261204023000;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

/** Execute the selected engine's real upgrades on existing rows, outside DAMA's DDL transaction. */
#[Group('critical')]
final class AccountDataMigrationTest extends KernelTestCase
{
    use RunsMigrations;

    private const string DEVICE_ENTRY = 'DoctrineMigrations\\Core\\Version20261201150000';
    private const string DEVICE_UNIQUENESS = Version20261204023000::class;
    private const string MAIL_OWNER = 'DoctrineMigrations\\Core\\Version20261201150100';
    private const string RESET_MAIL = 'DoctrineMigrations\\Core\\Version20261201224500';
    private const string RESET_ENTRY = 'DoctrineMigrations\\Core\\Version20261222200300';
    private const string CREATED_AT = '2031-03-01 10:00:00';
    private const array TABLES = ['mail_intent', 'invitation', 'password_reset_request', 'remember_device', 'app_user'];

    public function testExistingDevicesAndMailGainEntryAndProvenOwnershipWithoutLosingMetadata(): void
    {
        self::bootKernel();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $db = DriverManager::getConnection($em->getConnection()->getParams());

        foreach (self::TABLES as $table) {
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table));
        }
        $versions = $db->fetchFirstColumn('SELECT version FROM doctrine_migration_versions ORDER BY version');
        self::assertContains(self::DEVICE_ENTRY, $versions);
        self::assertContains(self::MAIL_OWNER, $versions);

        try {
            $this->migrate($db, self::MAIL_OWNER, false);
            $this->migrate($db, self::DEVICE_ENTRY, false);
            $this->legacyRows($db);
            $before = $this->rows($db);
            $this->migrate($db, self::DEVICE_ENTRY, true);
            $this->migrate($db, self::MAIL_OWNER, true);
            self::assertSame(['account', 'account', 'admin'], $db->fetchFirstColumn('SELECT entry FROM remember_device ORDER BY id'));
            self::assertSame([
                'confirm'  => 'customer',
                'email'    => 'customer',
                'invite'   => 'customer',
                'reset'    => 'customer',
                'unproven' => null,
            ], $db->fetchAllKeyValue('SELECT id, account_owner_id FROM mail_intent ORDER BY id'));

            foreach ($this->rows($db) as $table => $rows) {
                $retained = array_map(static fn (array $row): array => array_diff_key($row, [
                    'remember_device' === $table ? 'entry' : 'account_owner_id' => true,
                ]), $rows);
                self::assertSame($before[$table], $retained, $table . ' retains every existing value.');
            }
            $devices = $db->fetchAllAssociative('SELECT * FROM remember_device ORDER BY id');
            $this->migrate($db, self::DEVICE_UNIQUENESS, true);
            self::assertSame($devices, $db->fetchAllAssociative('SELECT * FROM remember_device ORDER BY id'));
            self::assertSame(0, $this->migrate($db, self::DEVICE_UNIQUENESS, true), 'An already repaired schema emits no SQL.');
            $index = $db->createSchemaManager()->introspectTableByUnquotedName('remember_device')->getIndex('uniq_device_series');
            self::assertSame(IndexType::UNIQUE, $index->getType());
            $indexedColumns = array_map(
                static fn (IndexedColumn $column): string => $column->getColumnName()->getIdentifier()->getValue(),
                $index->getIndexedColumns(),
            );
            self::assertSame(['series'], $indexedColumns);
            $expected = new SchemaTool($em)->getSchemaFromMetadata([
                $em->getClassMetadata(SignedInDevice::class),
                $em->getClassMetadata(MailIntent::class),
            ]);
            $manager = $db->createSchemaManager();

            foreach (['remember_device' => 'entry', 'mail_intent' => 'account_owner_id'] as $table => $column) {
                $actualColumn = $manager->introspectTableByUnquotedName($table)->getColumn($column);
                $expectedColumn = $expected->getTable($table)->getColumn($column);
                self::assertSame($expectedColumn->getTypeName(), $actualColumn->getTypeName());
                self::assertSame($expectedColumn->getLength(), $actualColumn->getLength());
                self::assertSame($expectedColumn->getDefault(), $actualColumn->getDefault());
                self::assertSame($expectedColumn->getNotnull(), $actualColumn->getNotnull());
            }
            $this->migrate($db, self::MAIL_OWNER, false);
            $this->migrate($db, self::DEVICE_ENTRY, false);
            self::assertSame($before, $this->rows($db), 'Both populated downgrades retain every surviving row and column.');
            $this->migrate($db, self::DEVICE_ENTRY, true);
            $this->migrate($db, self::MAIL_OWNER, true);
            $db->insert('remember_device', $this->device('new-device', 'staff') + ['entry' => 'admin']);
            self::assertSame('admin', $db->fetchOne('SELECT entry FROM remember_device WHERE id = ?', ['new-device']));
            $afterVersions = $db->fetchFirstColumn('SELECT version FROM doctrine_migration_versions ORDER BY version');
            self::assertSame($versions, $afterVersions, 'A historical schema probe must not change the migration ledger.');
            $db->executeStatement('DROP TABLE reset_mail_record');
            $this->migrate($db, self::RESET_MAIL, true);
            self::assertSame(['reset' => 'customer'], $db->fetchAllKeyValue('SELECT id, user_id FROM reset_mail_record'));
            $db->executeStatement('DELETE FROM password_reset_request');
            self::assertSame(['reset' => 'customer'], $db->fetchAllKeyValue('SELECT id, user_id FROM reset_mail_record'));
            self::assertSame(1, $this->migrate($db, self::RESET_ENTRY, true));
            self::assertSame(['reset' => 'admin'], $db->fetchAllKeyValue('SELECT id, entry FROM reset_mail_record'));
            $expectedReset = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(ResetMailRecord::class)])
                ->getTable('reset_mail_record');
            $actualReset = $manager->introspectTableByUnquotedName('reset_mail_record');
            self::assertTrue($manager->createComparator()->compareTables($actualReset, $expectedReset)->isEmpty());
            $this->migrate($db, self::RESET_ENTRY, false);
            self::assertSame(['reset' => 'customer'], $db->fetchAllKeyValue('SELECT id, user_id FROM reset_mail_record'));
            $this->migrate($db, self::RESET_ENTRY, true);
            $db->update('reset_mail_record', ['entry' => 'account'], ['id' => 'reset']);
            $this->expectException(AbortMigration::class);
            $this->migrate($db, self::RESET_ENTRY, false);
        } finally {
            $tableNames = array_map(
                static fn (OptionallyQualifiedName $name): string => $name->getUnqualifiedName()->getValue(),
                $db->createSchemaManager()->introspectTableNames(),
            );

            if (!in_array('reset_mail_record', $tableNames, true)) {
                $this->migrate($db, self::RESET_MAIL, true);
            }
            $db->executeStatement('DELETE FROM reset_mail_record');

            if (!$db->createSchemaManager()->introspectTableByUnquotedName('reset_mail_record')->hasColumn('entry')) {
                $this->migrate($db, self::RESET_ENTRY, true);
            }

            if (!$db->createSchemaManager()->introspectTableByUnquotedName('remember_device')->hasColumn('entry')) {
                $this->migrate($db, self::DEVICE_ENTRY, true);
            }

            if (!$db->createSchemaManager()->introspectTableByUnquotedName('mail_intent')->hasColumn('account_owner_id')) {
                $this->migrate($db, self::MAIL_OWNER, true);
            }

            // Historical SQLite down() rebuilds can discard hidden UNIQUE constraints; restore the current schema too.
            $this->migrate($db, self::DEVICE_UNIQUENESS, true);

            foreach (self::TABLES as $table) {
                $db->executeStatement('DELETE FROM ' . $table);
            }
            CustomerNumberRegister::forgetRetired($db);
            $db->close();
        }
    }

    private function legacyRows(Connection $db): void
    {
        foreach (['customer' => ['ROLE_CUSTOMER'], 'mixed' => ['ROLE_ADMIN', 'ROLE_CUSTOMER'], 'staff' => ['ROLE_ADMIN']] as $id => $profiles) {
            $db->insert('app_user', [
                'id'               => $id,
                'email'            => $id . '@example.invalid',
                'profiles'         => json_encode($profiles, JSON_THROW_ON_ERROR),
                'status'           => 'active',
                'locale'           => 'en',
                'security_version' => 1,
                'created_at'       => self::CREATED_AT,
            ]);
            $db->insert('remember_device', $this->device($id, $id));
        }

        foreach (['confirm' => 'confirm', 'email' => 'email_change', 'invite' => 'invite'] as $id => $purpose) {
            $db->insert('invitation', [
                'id'               => $id,
                'user_id'          => 'customer',
                'purpose'          => $purpose,
                'token_hash'       => hash('sha256', $id),
                'expires_at'       => self::CREATED_AT,
                'security_version' => 1,
                'created_at'       => self::CREATED_AT,
            ]);
        }
        $db->insert('password_reset_request', [
            'id'               => 'reset',
            'user_id'          => 'customer',
            'token_hash'       => hash('sha256', 'reset'),
            'expires_at'       => self::CREATED_AT,
            'security_version' => 1,
            'created_at'       => self::CREATED_AT,
        ]);

        foreach ([
            'confirm'  => 'account-confirm',
            'email'    => 'account-email-change',
            'invite'   => 'invitation',
            'reset'    => 'password-reset',
            'unproven' => 'account-exists',
        ] as $id => $occasion) {
            $db->insert('mail_intent', [
                'id'         => $id,
                'occasion'   => $occasion,
                'record_id'  => $id,
                'role'       => 'customer',
                'address'    => 'reassigned@example.invalid',
                'status'     => 'accepted',
                'attempts'   => 1,
                'takeovers'  => 0,
                'created_at' => self::CREATED_AT,
            ]);
        }
    }

    /** @return array<string, int|string> */
    private function device(string $id, string $owner): array
    {
        return [
            'id'                      => $id,
            'user_id'                 => $owner,
            'label'                   => 'Legacy device',
            'created_at'              => 1930125600,
            'last_used_at'            => 1930125660,
            'expires_at'              => 1930212000,
            'security_version'        => 1,
            'series'                  => 'legacy-series-' . $id,
            'validator_hash'          => hash('sha256', 'current-validator-' . $id),
            'previous_validator_hash' => hash('sha256', 'previous-validator-' . $id),
            'token_used_at'           => 1930125660,
            'remember_until'          => 1932717600,
        ];
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function rows(Connection $db): array
    {
        $rows = [];

        foreach (self::TABLES as $table) {
            $rows[$table] = $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id');

            foreach ($rows[$table] as &$row) {
                foreach ($row as &$value) {
                    if (is_resource($value)) {
                        $value = StreamContents::read($value);
                    }
                }
                unset($value);
            }
            unset($row);
        }

        return $rows;
    }
}
