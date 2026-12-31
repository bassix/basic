<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Infrastructure\Records\RecordExporter;
use App\Core\Shared\Presentation\Console\ExportRecordsCommand;
use App\Tests\Support\CarryOver;
use App\Tests\Support\DeclaredRecords;
use App\Tests\Support\ProjectSchema;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Uid\Uuid;

/**
 * What is lost, for columns (#2600): every kind of table with every kind of column. The columns come from the database itself, so a new
 * one needs no entry anywhere. Also what a type can carry, and the numbers that the database generates.
 */
#[Group('critical')]
final class RecordsCarryOverColumnsTest extends ApiTestCase
{
    use CarryOver;
    use ProjectSchema;
    use StaffAccounts;

    /** Tables of the starter and what a generated column computes: copied, from a source, translated, giving way, summed up; and two that stay behind. */
    private const array TABLES = [
        'contact_request' => 'LOWER(name)',
        'customer'        => 'LOWER(status)',
        'customer_person' => 'LOWER(email)',
        'app_user'        => 'LOWER(email)',
        'legacy_customer' => 'LOWER(revision)',
        'settings'        => 'LOWER(site_name)',
        'insights_daily'  => 'hits + 1',
        'page'            => 'LOWER(type)',
        'media_asset'     => 'LOWER(asset_key)',
    ];

    /** Rows that stay behind anyway; the export counts them. */
    private const array BEHIND = ['page', 'media_asset'];

    /** Own columns by what they hold; true: the value is lost, so the export names it. */
    private const array COLUMNS = ['own_value' => true, 'own_changed' => true, 'own_empty' => false, 'own_default' => false, 'own_flag' => false, 'own_generated' => false];

    private const array PROJECT = ['project_ticket', 'project_value', 'project_number', 'project_always', 'project_serial', 'project_loose', 'project_beside', 'project_further', 'project_first', 'project_second', 'project_kind', 'project_default'];

    /** Types of a column and what they hold, as SQL. Each value goes through every type of a declaration. */
    private const array KINDS = [
        'sqlite' => [
            'VARCHAR(80)'   => ["'plain'", "'12'", "'1'", "'012'", "'true'", "'12.00'", "'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.000'", "'{\"a\": 1}'", "''", "CAST('plain' AS BLOB)"],
            'INTEGER'       => ['12', '1', '0', '-3'],
            'BOOLEAN'       => ['1', '0'],
            'NUMERIC(10,2)' => ['12.5', '12.00', '0.12345678901234566'],
            'REAL'          => ['12.0', '0.1', '1e300', '0.12345678901234566', '9e999'],
            'DATETIME'      => ["'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.000'", "'2031-03-01 10:00:00.5'"],
            'BLOB'          => ["X'00FF5C'", "CAST(X'01FF00AB' AS TEXT)", "'plain'", "X'706C61696E'", "'12'", '12', '1', '1.5'],
            ''              => ["'plain'", "'12'", '12', "'1'", '1', "X'3132'", '1.5'],
        ],
        'mariadb' => [
            'VARCHAR(80)'           => ["'plain'", "'12'", "'1'", "'012'", "'true'", "'12.00'", "'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.000'", "'{\"a\": 1}'", "''", "'a\\\\x41'"],
            'CHAR(20)'              => ["'plain'", "'12'", "'1'"],
            'TINYINT(1)'            => ['1', '0', '2'],
            'BIGINT UNSIGNED'       => ['12', '1', '18446744073709551615'],
            'DECIMAL(10,2)'         => ['12.50', '12.00', '1.00'],
            'DOUBLE'                => ['12', '0.1', '1e300', '0.12345678901234566'],
            'FLOAT'                 => ['0.1', '1.5', '1.5000001', '16777216'],
            'BIT(8)'                => ["b'101'", "b'1'", "b'0'", "b'110101'"],
            "ENUM('0','1','plain')" => ["'0'", "'1'", "'plain'"],
            "SET('1','2')"          => ["'1'", "'2'", "'1,2'"],
            'DATETIME'              => ["'2031-03-01 10:00:00'"],
            'DATETIME(6)'           => ["'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.5'"],
            'DATE'                  => ["'2031-03-01'"],
            'TIME'                  => ["'10:00:00'"],
            'YEAR'                  => ['2031'],
            'JSON'                  => ["'{\"b\":1, \"a\":[]}'", "'12'", "'1'", "'true'"],
            'VARBINARY(80)'         => ["X'00FF5C'", "'plain'", "'12'", "'1'", "'2031-03-01 10:00:00'", "'a\\\\x41'"],
            'BLOB'                  => ["X'00FF5C'", "'plain'", "'12'"],
        ],
        'postgresql' => [
            'VARCHAR(80)'      => ["'plain'", "'12'", "'1'", "'012'", "'true'", "'t'", "'12.00'", "'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.000'", "'{\"a\": 1}'", "''", "'a\\x41'"],
            'CHAR(20)'         => ["'plain'", "'12'", "'1'"],
            'BOOLEAN'          => ['TRUE', 'FALSE'],
            'SMALLINT'         => ['12', '1', '0'],
            'BIGINT'           => ['12', '9223372036854775807'],
            'NUMERIC(10,2)'    => ['12.50', '12.00', '1.00'],
            'NUMERIC'          => ['12', '1', '99999999999999999999'],
            'DOUBLE PRECISION' => ['12', '0.1', '1e300', '0.12345678901234566', "'NaN'"],
            'REAL'             => ['0.1', '1.5000001', '16777216'],
            'BIT(3)'           => ["B'101'", "B'001'"],
            'BIT(1)'           => ["B'1'", "B'0'"],
            'TIMESTAMP(0)'     => ["'2031-03-01 10:00:00'", "'infinity'"],
            'TIMESTAMP'        => ["'2031-03-01 10:00:00'", "'2031-03-01 10:00:00.5'"],
            'TIMESTAMPTZ'      => ["'2031-03-01 10:00:00+02'"],
            'DATE'             => ["'2031-03-01'"],
            'JSON'             => ["'{\"b\":1, \"a\":[]}'", "'12'", "'1'", "'true'"],
            'JSONB'            => ["'{\"b\":1, \"a\":[]}'", "'12'", "'1'", "'true'"],
            'UUID'             => ["'0198c000-0000-7000-8000-000000000001'"],
            'BYTEA'            => ["'\\x00ff5c'", "'plain'", "'12'", "'1'", "convert_to('a\\x41', 'UTF8')", "convert_to('a\\b', 'UTF8')"],
        ],
    ];

    /** What a project declares in practice; it must arrive and not be refused. */
    private const array TRAVELS = [
        'sqlite'     => ['text VARCHAR(80)', 'int VARCHAR(80)', 'bool VARCHAR(80)', 'time VARCHAR(80)', 'json VARCHAR(80)', 'binary VARCHAR(80)', 'int INTEGER', 'bool INTEGER', 'text INTEGER', 'bool BOOLEAN', 'text NUMERIC(10,2)', 'text REAL', 'time DATETIME', 'text DATETIME', 'binary BLOB', 'text BLOB'],
        'mariadb'    => ['text VARCHAR(80)', 'int VARCHAR(80)', 'bool VARCHAR(80)', 'time VARCHAR(80)', 'json VARCHAR(80)', 'bool TINYINT(1)', 'int TINYINT(1)', 'int BIGINT UNSIGNED', 'text BIGINT UNSIGNED', 'text DECIMAL(10,2)', 'text DOUBLE', 'text FLOAT', 'int BIT(8)', 'bool BIT(8)', 'text BIT(8)', "bool ENUM('0','1','plain')", "int ENUM('0','1','plain')", "text ENUM('0','1','plain')", 'time DATETIME', 'time DATETIME(6)', 'text DATE', 'json JSON', 'binary VARBINARY(80)', 'binary BLOB', 'text BLOB'],
        'postgresql' => ['text VARCHAR(80)', 'int VARCHAR(80)', 'bool VARCHAR(80)', 'time VARCHAR(80)', 'json VARCHAR(80)', 'bool BOOLEAN', 'int BOOLEAN', 'bool SMALLINT', 'int SMALLINT', 'text NUMERIC(10,2)', 'text DOUBLE PRECISION', 'text REAL', 'text BIT(3)', 'bool BIT(1)', 'time TIMESTAMP(0)', 'time TIMESTAMP', 'text TIMESTAMPTZ', 'text DATE', 'json JSON', 'json JSONB', 'text UUID', 'binary BYTEA', 'text BYTEA'],
    ];

    /**
     * Defaults of a text column on every engine: type, default, declared type, rule and values as SQL. By the rule a row counts when it differs
     * from a new one (`exact`), always (`every`), or at least when it differs (`least`), because the engine writes this default in its own way.
     */
    private const array DEFAULTS = [
        ['VARCHAR(20)', '', 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', 'DEFAULT NULL', 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', 'DEFAULT (NULL)', 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', 'DEFAULT ((NULL))', 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', "DEFAULT 'text'", 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', "DEFAULT ('text')", 'text', 'exact', self::TEXTS],
        ['VARCHAR(20)', "DEFAULT (LOWER('TEXT'))", 'text', 'every', self::TEXTS],
        ['INTEGER', 'DEFAULT 5', 'int', 'exact', self::NUMBERS],
        ['INTEGER', 'DEFAULT -5', 'int', 'exact', self::NUMBERS],
    ];
    private const array TEXTS = ['NULL', "'text'", "'other'", "''"];
    private const array NUMBERS = ['NULL', '5', '-5', '0', '1', '2', '16'];
    private const array DEFAULTS_BY_ENGINE = [
        'sqlite' => [
            ['VARCHAR(20)', "DEFAULT ('te' || 'xt')", 'text', 'every', self::TEXTS],
            ['INTEGER', 'DEFAULT TRUE', 'int', 'every', self::NUMBERS],
            ['INTEGER', 'DEFAULT true', 'int', 'every', self::NUMBERS],
            ['INTEGER', 'DEFAULT FALSE', 'int', 'every', self::NUMBERS],
            ['VARCHAR(20)', 'DEFAULT FALSE', 'text', 'every', ['NULL', "'0'", "'custom'", "''"]],
            ['INTEGER', 'DEFAULT +5', 'int', 'exact', self::NUMBERS],
            ['INTEGER', 'DEFAULT 0x10', 'int', 'every', self::NUMBERS],
            ['VARCHAR(20)', 'DEFAULT 5', 'text', 'exact', ['NULL', "'5'", "'5.0'"]],
            ['INTEGER', "DEFAULT '5'", 'int', 'exact', self::NUMBERS],
            ['NUMERIC(10,2)', 'DEFAULT -1.50', 'text', 'exact', ['NULL', '-1.5', '1.5']],
            ['DATETIME', 'DEFAULT CURRENT_TIMESTAMP', 'time', 'every', ['NULL', "'2031-03-01 10:00:00'"]],
            ['BLOB', "DEFAULT x'00'", 'binary', 'every', ['NULL', "x'00'", "x'01'", "'text'"]],
            ['BLOB', "DEFAULT 'text'", 'binary', 'exact', ['NULL', "'text'", "x'74657874'"]],
        ],
        'mariadb' => [
            ['VARCHAR(20)', "DEFAULT (CONCAT('te', 'xt'))", 'text', 'every', self::TEXTS],
            ['INTEGER', 'DEFAULT TRUE', 'int', 'least', self::NUMBERS],
            ['INTEGER', 'DEFAULT false', 'int', 'least', self::NUMBERS],
            ['VARCHAR(20)', 'DEFAULT FALSE', 'text', 'least', ['NULL', "'0'", "'custom'", "''"]],
            ['INTEGER', 'DEFAULT +5', 'int', 'least', self::NUMBERS],
            ['INTEGER', 'DEFAULT 0x10', 'int', 'least', self::NUMBERS],
            ['DECIMAL(10,2)', 'DEFAULT -1.50', 'text', 'least', ['NULL', '-1.5', '1.5']],
            ['FLOAT', 'DEFAULT 0.1', 'text', 'every', ['NULL', '0.1', '0.1000001']],
            ['DATETIME', 'DEFAULT CURRENT_TIMESTAMP', 'time', 'every', ['NULL', "'2031-03-01 10:00:00'"]],
            ['VARBINARY(20)', "DEFAULT x'00'", 'binary', 'least', ['NULL', "x'00'", "x'01'"]],
        ],
        'postgresql' => [
            ['VARCHAR(20)', "DEFAULT ('te' || 'xt')", 'text', 'every', self::TEXTS],
            ['BOOLEAN', 'DEFAULT TRUE', 'bool', 'every', ['NULL', 'TRUE', 'FALSE']],
            ['BOOLEAN', 'DEFAULT false', 'bool', 'every', ['NULL', 'TRUE', 'FALSE']],
            ['INTEGER', 'DEFAULT +5', 'int', 'least', self::NUMBERS],
            ['INTEGER', 'DEFAULT 0x10', 'int', 'least', self::NUMBERS],
            ['NUMERIC(10,2)', 'DEFAULT -1.50', 'text', 'least', ['NULL', '-1.5', '1.5']],
            ['TIMESTAMP(0)', 'DEFAULT CURRENT_TIMESTAMP', 'time', 'every', ['NULL', "'2031-03-01 10:00:00'"]],
            ['BIT(8)', "DEFAULT x'00'", 'text', 'least', ['NULL', "x'00'", "x'01'"]],
            ['BYTEA', "DEFAULT '\\x00'", 'binary', 'least', ['NULL', "'\\x00'", "'\\x01'"]],
        ],
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();
        $db = self::outside();
        self::takeAway($db);
        $engine = self::engine($db);
        $blob = $db->getDatabasePlatform()->getBlobTypeDeclarationSQL([]);

        foreach (self::TABLES as $table => $expression) {
            foreach (['own_value VARCHAR(40)', "own_changed VARCHAR(40) NOT NULL DEFAULT 'it''s'", 'own_empty VARCHAR(40)', 'own_default INT NOT NULL DEFAULT 5', 'own_flag SMALLINT NOT NULL DEFAULT 0', 'own_generated ' . (str_contains($expression, '+') ? 'INT' : 'VARCHAR(255)') . ' GENERATED ALWAYS AS (' . $expression . ') ' . ('postgresql' === $engine ? 'STORED' : 'VIRTUAL')] as $column) {
                $db->executeStatement('ALTER TABLE ' . $table . ' ADD COLUMN ' . $column);
            }
        }
        $db->executeStatement('CREATE TABLE project_ticket (id ' . ('mariadb' === $engine ? 'BINARY(16)' : $blob) . ' NOT NULL, name VARCHAR(40) NOT NULL, photo ' . $blob . ', made_at ' . ('mariadb' === $engine ? 'DATETIME' : 'TIMESTAMP') . ' DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id))');
        $db->executeStatement('CREATE TABLE project_value (id VARCHAR(36) NOT NULL, value VARCHAR(80), PRIMARY KEY (id))');
        $number = ['sqlite' => 'INTEGER PRIMARY KEY AUTOINCREMENT', 'mariadb' => 'INT AUTO_INCREMENT PRIMARY KEY', 'postgresql' => 'INT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY'][$engine];
        $db->executeStatement('CREATE TABLE project_number (id ' . $number . ', name VARCHAR(40))');
        // On PostgreSQL and MariaDB a counter does not come back with the transaction of a test, so this one has a table of its own.
        $db->executeStatement('CREATE TABLE project_further (id ' . $number . ', name VARCHAR(40))');

        if ('postgresql' === $engine) {
            // The other ways a number is generated: serial, a sequence that only the default names, and the one that Doctrine asks itself.
            $db->executeStatement('CREATE TABLE project_always (id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name VARCHAR(40))');
            $db->executeStatement('CREATE TABLE project_serial (id SERIAL PRIMARY KEY, name VARCHAR(40))');
            $db->executeStatement('CREATE SEQUENCE project_free');
            $db->executeStatement("CREATE TABLE project_loose (id INT DEFAULT nextval('project_free') PRIMARY KEY, name VARCHAR(40))");
            $db->executeStatement('CREATE SEQUENCE project_beside_id_seq');
            $db->executeStatement('CREATE TABLE project_beside (id INT PRIMARY KEY, name VARCHAR(40))');
            $db->executeStatement('CREATE SEQUENCE project_shared');

            foreach (['project_first', 'project_second'] as $table) {
                $db->executeStatement('CREATE TABLE ' . $table . " (id INT DEFAULT nextval('project_shared') PRIMARY KEY, name VARCHAR(40))");
            }
        }
        $kinds = array_keys(self::KINDS[$engine]);
        $db->executeStatement('CREATE TABLE project_kind (id VARCHAR(36) NOT NULL' . implode('', array_map(static fn (int $number, string $kind): string => ', c' . $number . ' ' . $kind . ('mariadb' === $engine ? ' NULL' : ''), array_keys($kinds), $kinds)) . ', PRIMARY KEY (id))');
        $defaults = [...self::DEFAULTS, ...self::DEFAULTS_BY_ENGINE[$engine]];
        $db->executeStatement('CREATE TABLE project_default (id VARCHAR(36) NOT NULL' . implode('', array_map(static fn (int $number, array $default): string => ', d' . $number . ' ' . $default[0] . ' ' . $default[1], array_keys($defaults), $defaults)) . ', PRIMARY KEY (id))');
        $db->close();
    }

    public static function tearDownAfterClass(): void
    {
        $db = self::outside();
        self::takeAway($db);
        $db->close();
        parent::tearDownAfterClass();
    }

    public function testEveryValueInAColumnThatNobodyDeclaredIsNamed(): void
    {
        $this->clear();
        $this->fill();
        $lost = [];

        foreach (array_diff(array_keys(self::TABLES), self::BEHIND) as $table) {
            foreach (array_keys(self::COLUMNS, true, true) as $column) {
                $lost[] = '  ' . $table . '.' . $column . ('insights_daily' === $table ? ' (2)' : ' (1)');
            }
        }
        $command = new CommandTester(new ExportRecordsCommand($this->exporter()));
        self::assertSame(0, $command->execute(['--dry-run' => true]));
        self::assertEqualsCanonicalizing($lost, $this->ownLines($command->getDisplay()), 'the dry run names them');
        self::assertSame(1, $command->execute([]));
        self::assertEqualsCanonicalizing($lost, $this->ownLines($command->getDisplay()), 'the export refuses');
        self::assertStringContainsString('--accept=project-columns', $command->getDisplay());
        self::assertSame([], glob($this->root . '/carry-over/*'));
        self::assertSame(0, $command->execute(['--accept' => [RecordExporter::PROJECT_COLUMNS]]));
        self::assertEqualsCanonicalizing($lost, $this->ownLines($command->getDisplay()), 'and names them again in the result');
        self::assertStringContainsString('Accepted with --accept=project-columns: Columns of the project are not declared and stay behind', $command->getDisplay());
    }

    /** What a declaration leaves behind on purpose is no obstacle, but it is named with its number and its reason. */
    public function testAColumnThatADeclarationLeavesBehindIsNamed(): void
    {
        $this->clear();

        foreach (['one' => 'kept', 'two' => 'kept', 'three' => null] as $id => $value) {
            self::db()->insert('project_value', ['id' => $id, 'value' => $value]);
        }
        $command = new CommandTester(new ExportRecordsCommand($this->exporter(new DeclaredRecords(new RecordTable('Values', 'project_value', 'id', leaves: ['value' => 'only for the old printer', 'gone' => 'the release dropped it'])))));

        foreach ([true, false] as $dryRun) {
            self::assertSame(0, $command->execute(['--dry-run' => $dryRun]), $command->getDisplay());
            self::assertStringContainsString('Not carried over: 2 × project_value.value (only for the old printer)', $command->getDisplay());
            self::assertStringNotContainsString('project_value.gone', $command->getDisplay());
        }
        // The starter has one such column. The default addresses and the main person of a customer do travel, so nothing is said about them.
        $this->clear();
        self::sample(self::db(), 'settings', ['id' => 1, 'home_page_id' => 'a-page', 'default_share_image' => null, 'blog_view' => 'grid'] + $this->values());
        $customer = (string) self::sample(self::db(), 'customer', ['status' => 'active', 'trashed_at' => null, 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'main_person_id' => null] + $this->values())['id'];
        $person = (string) self::sample(self::db(), 'customer_person', ['customer_id' => $customer] + $this->values())['id'];
        $address = (string) self::sample(self::db(), 'customer_address', ['customer_id' => $customer])['id'];
        self::db()->update('customer', ['default_billing_address_id' => $address, 'main_person_id' => $person], ['id' => $customer]);
        $left = array_column($this->exporter()->export(true)->left, 'count', 'table');
        self::assertSame(1, $left['settings.home_page_id'] ?? null);
        self::assertSame([], array_filter(array_keys($left), static fn (string $name): bool => str_starts_with($name, 'customer')));
    }

    public function testADeclarationThatTheDatabaseDoesNotFulfilIsNamed(): void
    {
        $this->clear();
        $good = new DeclaredRecords(new RecordTable('Values', 'project_value', 'id value'));
        $path = (string) $this->exporter($good)->export(false)->path;

        foreach (['project_value.seats' => new RecordTable('Values', 'project_value', 'id value seats:int'), 'project_nowhere' => new RecordTable('Values', 'project_nowhere', 'id')] as $missing => $table) {
            $message = 'A declaration names what this database does not have: ' . $missing . '.';
            $this->assertRefused($message, fn (): RecordReport => $this->exporter(new DeclaredRecords($table))->export(true));
            $this->assertRefused($message, fn (): RecordReport => $this->exporter(new DeclaredRecords($table))->export(false));
            $this->assertRefused($message, fn (): RecordReport => $this->importer(new DeclaredRecords($table))->import($path, true));
            $this->assertRefused($message, fn (): RecordReport => $this->importer(new DeclaredRecords($table))->import($path, false));
        }
    }

    /** The dry run and the export give the same answer for every value, and what travels is the same afterwards. */
    public function testAValueArrivesAsItIsOrIsRefused(): void
    {
        $values = [
            ['text', 'plain', true], ['text', '', true], ['text', "caf\xc3\xa9 \u{1F600}", true], ['json', '{"b":1,"a":[]}', true],
            ['int', '12', true], ['int', '-3', true], ['int', '12.50', false], ['int', '99999999999999999999', false], ['int', 'many', false], ['int', '', false],
            ['bool', '1', true], ['bool', '0', true], ['bool', '2', false], ['bool', 'maybe', false],
            ['time', '2031-03-01 10:00:00', true], ['time', '2031-03-01 10:00:00.123456', false], ['time', '2031-03-01 10:00:00+02', false], ['time', 'yesterday', false],
            ['binary', 'plain', true],
        ];
        $wrong = [];

        foreach ($values as [$type, $value, $travels]) {
            $this->clear();
            self::db()->insert('project_value', ['id' => 'one', 'value' => $value]);
            $declared = new DeclaredRecords(new RecordTable('Values', 'project_value', 'id value:' . $type));
            $said = [];

            foreach ([true, false] as $dryRun) {
                try {
                    $path = $this->exporter($declared)->export($dryRun)->path;
                    $said[] = null;
                } catch (RecordsRefused $refused) {
                    $said[] = $refused->getMessage();
                }
            }
            $expected = $travels ? null : 'project_value, row 1: the value in value cannot travel as `' . $type . '` without a change. Correct the value, or the type in the declaration (docs/records-carry-over.md).';
            $wrong = [...$wrong, ...($said === [$expected, $expected] ? [] : [$type . ' ' . $value . ': ' . implode(' | ', array_map(strval(...), $said))])];

            if ($travels && isset($path)) {
                $this->clear();
                $this->importer($declared)->import($path, false);
                $wrong = [...$wrong, ...($value === (string) self::db()->fetchOne('SELECT value FROM project_value') ? [] : [$type . ' ' . $value . ' arrived changed'])];
            }
        }
        self::assertSame([], $wrong);
        // The same for a time that a source hands over as an object.
        $object = static fn (string $time): DeclaredRecords => new DeclaredRecords(new RecordTable('Values', 'project_value', 'id value:time', source: static fn (): array => [['id' => 'one', 'value' => new \DateTimeImmutable($time)]], differs: 'a test'));
        self::assertSame(1, $this->exporter($object('2031-03-01 10:00:00'))->export(true)->tables['project_value']['read']);
        $this->assertRefused('project_value, row 1: the value in value cannot travel as `time` without a change.', fn (): RecordReport => $this->exporter($object('2031-03-01 10:00:00.5'))->export(true));
    }

    public function testBytesTravelAsBinaryAndAreRefusedAsText(): void
    {
        $this->clear();
        $id = "\x01\x9a\x00\xff" . str_repeat("\xfe", 12);
        self::db()->insert('project_ticket', ['id' => $id, 'name' => 'one', 'photo' => "\x00\xffphoto", 'made_at' => '2031-03-01 10:00:00'], ['id' => ParameterType::LARGE_OBJECT, 'photo' => ParameterType::LARGE_OBJECT]);
        $as = static fn (string $columns): DeclaredRecords => new DeclaredRecords(new RecordTable('Tickets', 'project_ticket', $columns));

        foreach ([true, false] as $dryRun) {
            $this->assertRefused('project_ticket, row 1: the value in id cannot travel as `text`', fn (): RecordReport => $this->exporter($as('id name photo made_at:time'))->export($dryRun));
        }
        // A default that is no plain value is never evaluated, so its value counts as an own one.
        self::assertSame(['project_ticket.made_at (1)'], array_merge(...array_map(static fn (RecordObstacle $obstacle): array => $obstacle->items, $this->exporter($as('id:binary name photo:binary'))->obstacles())));
        $path = (string) $this->exporter($as('id:binary name photo:binary made_at:time'))->export(false)->path;
        $this->clear();
        $this->importer($as('id:binary name photo:binary made_at:time'))->import($path, false);
        $row = self::db()->fetchAssociative('SELECT id, name, photo FROM project_ticket');
        self::assertIsArray($row);
        self::assertSame([$id, 'one', "\x00\xffphoto"], array_map(static fn (mixed $value): mixed => \is_resource($value) ? stream_get_contents($value) : $value, array_values($row)));

        if ('sqlite' !== self::engine(self::db())) {
            return;
        }
        // The UUID type of Symfony writes its bytes as text. A source has to say so, and `adapt` sees it before the Base64.
        self::db()->executeStatement('UPDATE project_ticket SET id = CAST(id AS TEXT)');
        $seen = null;
        $source = static function (string $columns) use (&$seen): DeclaredRecords {
            return new DeclaredRecords(new RecordTable('Tickets', 'project_ticket', 'id:binary name', source: static fn (): iterable => self::db()->iterateAssociative('SELECT ' . $columns . ' FROM project_ticket'), adapt: static function (array $row) use (&$seen): array {
                $seen = $row['id'];

                return $row;
            }, leaves: ['photo' => 'a test', 'made_at' => 'a test'], differs: 'a test'));
        };
        $this->assertRefused('project_ticket, row 1: the value in id cannot travel as `binary`', fn (): RecordReport => $this->exporter($source('id, name'))->export(true));
        $path = (string) $this->exporter($source('id, typeof(id) AS "id:class", name'))->export(false)->path;
        $this->clear();
        $this->importer($source('id, name'))->import($path, false);
        self::assertSame('text:' . base64_encode($id), $seen);
        self::assertSame('text ' . strtoupper(bin2hex($id)), self::db()->fetchOne("SELECT typeof(id) || ' ' || hex(id) FROM project_ticket"));
    }

    public function testAGeneratedNumberContinuesAfterTheLastRowOfTheFile(): void
    {
        $postgresql = 'postgresql' === self::engine(self::db());

        foreach ($postgresql ? ['project_number', 'project_always', 'project_serial', 'project_loose', 'project_beside'] : ['project_number'] as $table) {
            $this->clear();

            foreach ([1, 50] as $id) {
                self::db()->executeStatement('INSERT INTO ' . $table . ' (id, name)' . ('project_always' === $table ? ' OVERRIDING SYSTEM VALUE' : '') . ' VALUES (' . $id . ", 'old')");
            }
            $declared = new DeclaredRecords(new RecordTable('Numbers', $table, 'id:int name'));
            $path = (string) $this->exporter($declared)->export(false)->path;
            $this->clear();
            $this->importer($declared)->import($path, false);

            // The first booking after the opening. Doctrine asks the sequence beside the table itself.
            if ('project_beside' === $table) {
                self::db()->executeStatement("INSERT INTO project_beside (id, name) VALUES (nextval('project_beside_id_seq'), 'new')");
            } else {
                self::db()->insert($table, ['name' => 'new']);
            }
            self::assertSame(['1', '50', '51'], array_map(strval(...), self::db()->fetchFirstColumn('SELECT id FROM ' . $table . ' ORDER BY id')), $table);
        }
    }

    /**
     * Declared type, type of the column and value: the same in the database afterwards, or refused by the dry run and by the export. Never
     * changed, and never refused as late as by the import.
     */
    public function testEveryTypeInEveryColumnArrivesAsItIsOrIsRefused(): void
    {
        $this->clear();
        $engine = self::engine(self::db());
        $wrong = $travelled = [];

        foreach (array_keys(self::KINDS[$engine]) as $number => $kind) {
            foreach (self::KINDS[$engine][$kind] as $value) {
                foreach (['text', 'int', 'bool', 'time', 'json', 'binary'] as $type) {
                    self::db()->executeStatement('DELETE FROM project_kind');
                    self::db()->executeStatement('INSERT INTO project_kind (id, c' . $number . ") VALUES ('one', " . $value . ')');
                    $before = $this->raw($engine, 'c' . $number, $kind);
                    $declared = new DeclaredRecords(new RecordTable('Kinds', 'project_kind', 'id c' . $number . ':' . $type));
                    $case = $type . ' ' . $kind . ' ' . $value;
                    $refused = [];
                    $path = null;

                    foreach ([true, false] as $dryRun) {
                        try {
                            $path = $this->exporter($declared)->export($dryRun)->path;
                        } catch (RecordsRefused $error) {
                            $refused[] = $error->getMessage();
                        }
                    }

                    if ([] !== $refused || null === $path) {
                        $named = \count(array_filter($refused, static fn (string $message): bool => str_starts_with($message, 'project_kind, row 1: the value in c' . $number . ' cannot travel as `' . $type . '`')));
                        $wrong = [...$wrong, ...(2 === $named ? [] : [$case . ': ' . implode(' | ', $refused)])];

                        continue;
                    }
                    self::db()->executeStatement('DELETE FROM project_kind');

                    try {
                        $this->importer($declared)->import($path, false);
                        $after = $this->raw($engine, 'c' . $number, $kind);
                        $wrong = [...$wrong, ...($before === $after ? [] : [$case . ' arrived changed: ' . $before . ' became ' . $after])];
                    } catch (RecordsRefused $error) {
                        $wrong[] = $case . ' was refused only by the import: ' . $error->getMessage();
                    }
                    $travelled[$type . ' ' . $kind] = true;
                    unlink($path);
                }
            }
        }
        self::assertSame([], $wrong);
        self::assertSame([], array_values(array_diff(self::TRAVELS[$engine], array_keys($travelled))), 'these are refused with every value');
    }

    /**
     * Which value next to which default counts as an own one. The engine itself says what a new row holds. A column that is declared arrives with
     * the same value, an empty field too.
     */
    public function testAnEmptyFieldBesideADefaultIsAValueToo(): void
    {
        $this->clear();
        $engine = self::engine(self::db());
        $defaults = [...self::DEFAULTS, ...self::DEFAULTS_BY_ENGINE[$engine]];
        $names = array_map(static fn (int $number): string => 'd' . $number, array_keys($defaults));
        $wrong = [];

        foreach ($defaults as $number => [$kind, $default, $type, $rule, $values]) {
            $column = 'd' . $number;
            $others = array_fill_keys(array_diff($names, [$column]), 'a test');

            foreach ($values as $value) {
                self::db()->executeStatement('DELETE FROM project_default');
                self::db()->executeStatement("INSERT INTO project_default (id) VALUES ('new')");
                $new = $this->raw($engine, $column, $kind, 'project_default');
                self::db()->executeStatement('DELETE FROM project_default');
                self::db()->executeStatement('INSERT INTO project_default (id, ' . $column . ") VALUES ('one', " . $value . ')');
                $before = $this->raw($engine, $column, $kind, 'project_default');
                $named = array_merge(...array_map(static fn (RecordObstacle $obstacle): array => $obstacle->items, $this->exporter(new DeclaredRecords(new RecordTable('Defaults', 'project_default', 'id', leaves: $others)))->obstacles()));
                $counted = $named === ['project_default.' . $column . ' (1)'];
                $right = match ($rule) {
                    'exact' => $counted === ($before !== $new),
                    'every' => $counted,
                    default => $counted || $before === $new,
                };
                $case = $kind . ' ' . $default . ' with ' . $value;
                $wrong = [...$wrong, ...($right ? [] : [$case . ' is ' . ($counted ? '' : 'not ') . 'counted'])];
                $declared = new DeclaredRecords(new RecordTable('Defaults', 'project_default', 'id ' . $column . ':' . $type, leaves: $others));
                $path = (string) $this->exporter($declared)->export(false)->path;
                self::db()->executeStatement('DELETE FROM project_default');
                $this->importer($declared)->import($path, false);
                $after = $this->raw($engine, $column, $kind, 'project_default');
                $wrong = [...$wrong, ...($before === $after ? [] : [$case . ' arrived changed: ' . $before . ' became ' . $after])];
                unlink($path);
            }
        }
        self::assertSame([], $wrong);
    }

    public function testACounterThatIsFurtherAlreadyStays(): void
    {
        $table = new DeclaredRecords(new RecordTable('Numbers', 'project_further', 'id:int name'));
        $this->clear();
        self::db()->insert('project_further', ['id' => 50, 'name' => 'old']);
        $path = (string) $this->exporter($table)->export(false)->path;
        $this->clear();

        // The new installation has already given out a hundred numbers.
        if ('postgresql' === self::engine(self::db())) {
            self::db()->executeQuery("SELECT setval(pg_get_serial_sequence('project_further', 'id'), 100)");
        } else {
            self::db()->insert('project_further', ['id' => 100, 'name' => 'gone']);
            $this->clear();
        }
        $this->importer($table)->import($path, false);
        self::db()->insert('project_further', ['name' => 'new']);
        self::assertSame(['50', '101'], array_map(strval(...), self::db()->fetchFirstColumn('SELECT id FROM project_further ORDER BY id')));
    }

    public function testTwoTablesCanShareOneCounter(): void
    {
        if ('postgresql' !== self::engine(self::db())) {
            // Only there a counter is an object beside the tables.
            $this->expectNotToPerformAssertions();

            return;
        }
        $first = new RecordTable('Numbers', 'project_first', 'id:int name');
        $second = new RecordTable('Numbers', 'project_second', 'id:int name');

        // Position of the counter before the import, whether that number is already given out, and the number that comes next.
        foreach ([[1, false, 51], [50, true, 51], [51, false, 51], [100, true, 101], [100, false, 100]] as [$position, $used, $next]) {
            foreach ([[$first, $second], [$second, $first]] as $order) {
                foreach ([[50, 7], [7, 50]] as [$one, $two]) {
                    $this->clear();
                    self::db()->insert('project_first', ['id' => $one, 'name' => 'old']);
                    self::db()->insert('project_second', ['id' => $two, 'name' => 'old']);
                    $path = (string) $this->exporter(new DeclaredRecords(...$order))->export(false)->path;
                    $this->clear();
                    self::db()->executeQuery("SELECT setval('project_shared', " . $position . ', ' . ($used ? 'TRUE' : 'FALSE') . ')');
                    $this->importer(new DeclaredRecords(...$order))->import($path, false);
                    self::db()->insert('project_first', ['name' => 'new']);
                    self::db()->insert('project_second', ['name' => 'new']);
                    $given = array_map(static fn (string $table): int => (int) self::db()->fetchOne('SELECT id FROM ' . $table . " WHERE name = 'new'"), ['project_first', 'project_second']);
                    self::assertSame($next . ' ' . ($next + 1), implode(' ', $given), $order[0]->name . ' first, counter at ' . $position);
                    unlink($path);
                }
            }
        }
    }

    /** The bytes of a value in the database, on SQLite with the way it is stored. */
    private function raw(string $engine, string $column, string $kind, string $table = 'project_kind'): string
    {
        $raw = self::db()->fetchOne('SELECT ' . match (true) {
            'sqlite' === $engine                          => 'typeof(' . $column . ") || ' ' || hex(" . $column . ')',
            'postgresql' === $engine && 'BYTEA' === $kind => 'encode(' . $column . ", 'hex')",
            'postgresql' === $engine                      => 'encode(convert_to(CAST(' . $column . " AS TEXT), 'UTF8'), 'hex')",
            'FLOAT' === $kind                             => 'HEX(CONCAT(CAST(' . $column . ' AS DOUBLE)))',
            default                                       => 'HEX(CONCAT(' . $column . '))',
        } . ' FROM ' . $table);

        return null === $raw ? 'NULL' : (string) $raw;
    }

    /** One row in every table, with a value of its own in two columns. */
    private function fill(): void
    {
        $customer = Uuid::v7()->toRfc4122();
        $special = [
            'customer'        => ['id' => $customer, 'status' => 'active', 'trashed_at' => null, 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'main_person_id' => null],
            'customer_person' => ['customer_id' => $customer, 'email' => 'person@example.org'],
            'app_user'        => ['email' => 'staff@example.org', 'profiles' => '["ROLE_ADMIN"]', 'status' => 'active'],
            'settings'        => ['id' => 1, 'default_share_image' => null, 'blog_view' => 'grid'],
            'media_asset'     => ['folder_id' => null],
            // Two paths that the import masks and adds up.
            'insights_daily' => ['day' => '2031-03-01', 'metric' => 'page', 'bucket' => '/en/profile/name%40example.org'],
        ];

        foreach (array_diff(array_keys(self::TABLES), ['legacy_customer']) as $table) {
            self::sample(self::db(), $table, ($special[$table] ?? []) + $this->values());
        }
        self::sample(self::db(), 'insights_daily', ['bucket' => '/en/profile/name%2540example.org'] + $special['insights_daily'] + $this->values());
        self::sample(self::db(), 'legacy_customer', ['user_id' => self::db()->fetchOne('SELECT id FROM app_user'), 'default_id' => null] + $this->values());
    }

    /** @return array<string, bool|int|string|null> */
    private function values(): array
    {
        return ['own_value' => 'own', 'own_changed' => "It's", 'own_empty' => null, 'own_default' => 5, 'own_flag' => 0, 'own_generated' => null];
    }

    /** @return list<string> */
    private function ownLines(string $output): array
    {
        return array_values(array_filter(explode("\n", $output), static fn (string $line): bool => str_contains($line, '.own_')));
    }

    private function clear(): void
    {
        $this->empty();

        foreach (array_intersect(self::PROJECT, array_map(strval(...), self::getContainer()->get(\App\Core\Shared\Infrastructure\Records\LeftBehind::class)->tables())) as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
    }

    private static function takeAway(\Doctrine\DBAL\Connection $db): void
    {
        foreach (array_keys(self::TABLES) as $table) {
            self::dropColumns($db, $table, array_reverse(array_keys(self::COLUMNS)));
        }

        foreach (self::PROJECT as $table) {
            self::dropTable($db, $table);
        }

        if ('postgresql' === self::engine($db)) {
            $db->executeStatement('DROP SEQUENCE IF EXISTS project_free');
            $db->executeStatement('DROP SEQUENCE IF EXISTS project_beside_id_seq');
            $db->executeStatement('DROP SEQUENCE IF EXISTS project_shared');
        }
    }
}
