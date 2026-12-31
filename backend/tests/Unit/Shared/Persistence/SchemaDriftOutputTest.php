<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared\Persistence;

use App\Core\Shared\Infrastructure\Persistence\MariaDbCollationException;
use Doctrine\DBAL\Schema\Column;
use Doctrine\DBAL\Types\Types;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\Process;

#[Group('critical')]
final class SchemaDriftOutputTest extends TestCase
{
    public function testMariaDbCollationExceptionsRejectHiddenLiveColumnDrift(): void
    {
        foreach (['email' => 254, 'name_lower' => 300] as $name => $length) {
            $expected = new Column($name, Types::STRING, ['length' => $length, 'notnull' => true]);
            $actual = [
                'DATA_TYPE'                => 'varchar',
                'COLUMN_TYPE'              => 'varchar(' . $length . ')',
                'CHARACTER_MAXIMUM_LENGTH' => (string) $length,
                'IS_NULLABLE'              => 'NO',
                'COLUMN_DEFAULT'           => null,
                'CHARACTER_SET_NAME'       => 'utf8mb4',
                'COLLATION_NAME'           => 'utf8mb4_bin',
                'EXTRA'                    => '',
                'COLUMN_COMMENT'           => '',
            ];
            self::assertTrue(MariaDbCollationException::matches($expected, $actual), $name);

            $asciiString = new Column($name, Types::ASCII_STRING, ['length' => $length, 'notnull' => true]);
            self::assertTrue(MariaDbCollationException::matches($asciiString, $actual), $name . ': mapped ASCII string');

            foreach ([Types::TEXT, Types::INTEGER] as $type) {
                $differentType = new Column($name, $type, ['length' => $length, 'notnull' => true]);
                self::assertFalse(MariaDbCollationException::matches($differentType, $actual), $name . ': mapped ' . $type);
            }

            foreach ([
                'shorter length'  => ['COLUMN_TYPE' => 'varchar(128)', 'CHARACTER_MAXIMUM_LENGTH' => '128'],
                'nullable'        => ['IS_NULLABLE' => 'YES'],
                'default'         => ['COLUMN_DEFAULT' => "'unexpected'"],
                'different type'  => ['DATA_TYPE' => 'char', 'COLUMN_TYPE' => 'char(' . $length . ')'],
                'wrong collation' => ['COLLATION_NAME' => 'utf8mb4_unicode_ci'],
                'wrong charset'   => ['CHARACTER_SET_NAME' => 'utf8'],
                'generated value' => ['EXTRA' => 'VIRTUAL GENERATED'],
                'changed comment' => ['COLUMN_COMMENT' => 'unexpected'],
            ] as $mutation => $changes) {
                self::assertFalse(MariaDbCollationException::matches($expected, array_replace($actual, $changes)), $name . ': ' . $mutation);
            }
            unset($actual['COLUMN_DEFAULT']);
            self::assertFalse(MariaDbCollationException::matches($expected, $actual), 'Missing live fields fail closed.');
            self::assertFalse(MariaDbCollationException::matches($expected, []), 'A missing live column fails closed.');
        }
    }

    public function testSqliteCannotIgnoreAMissingOrDifferentUniqueConstraint(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'schema-drift-');
        self::assertIsString($path);

        try {
            $db = new \PDO('sqlite:' . $path);
            $db->exec('CREATE TABLE managed_page (id VARCHAR(36) NOT NULL, owner_id VARCHAR(36) NOT NULL)');
            $statement = 'CREATE UNIQUE INDEX uniq_managed_owner ON managed_page (owner_id);';
            $check = $this->sqliteFixtureCheck($path, $statement);
            self::assertSame(1, $check->getExitCode());

            $db->exec('DROP TABLE managed_page');
            $db->exec('CREATE TABLE managed_page (id VARCHAR(36) UNIQUE, owner_id VARCHAR(36) NOT NULL)');
            $check = $this->sqliteFixtureCheck($path, $statement);
            self::assertSame(1, $check->getExitCode());

            $db->exec('DROP TABLE managed_page');
            $db->exec('CREATE TABLE managed_page (id VARCHAR(36) NOT NULL, owner_id VARCHAR(36) UNIQUE)');
            $check = $this->sqliteFixtureCheck($path, $statement);
            self::assertSame(1, $check->getExitCode(), 'A correct constraint cannot hide other column drift.');
        } finally {
            unlink($path);
        }
    }

    #[DataProvider('dumps')]
    public function testOnlyExactDocumentedStatementsPass(string $engine, string $dump, bool $passes): void
    {
        $process = new Process(
            [PHP_BINARY, \dirname(__DIR__, 5) . '/bin/check/schema-drift.php', $engine],
            env: ['APP_ENV' => 'test', 'DB' => 'sqlite', 'DATABASE_URL' => 'sqlite:///:memory:'],
        );
        $process->setInput($dump);
        $process->run();

        self::assertSame($passes ? 0 : 1, $process->getExitCode(), $process->getErrorOutput());

        if ($passes) {
            self::assertStringContainsString('Schema matches mapping', $process->getOutput());

            if ('' !== trim($dump)) {
                self::assertStringContainsString('Allowed:', $process->getOutput());
            }
        } else {
            self::assertNotSame('', $process->getErrorOutput());
            self::assertStringNotContainsString('Schema matches mapping', $process->getOutput());
        }
    }

    /** @return iterable<string, array{string, string, bool}> */
    public static function dumps(): iterable
    {
        $email = 'ALTER TABLE app_user CHANGE email email VARCHAR(254) NOT NULL;';
        $folder = 'ALTER TABLE media_folder CHANGE name_lower name_lower VARCHAR(300) NOT NULL;';

        foreach (['sqlite', 'mariadb', 'postgres'] as $engine) {
            yield $engine . ' clean' => [$engine, "\n", true];

            yield $engine . ' unexpected index drop' => [$engine, 'DROP INDEX uniq_mail_delivery_report_hash;', false];

            yield $engine . ' diagnostics are not SQL' => [$engine, 'Database connection failed', false];
        }

        yield 'MariaDB exceptions require live MariaDB definitions' => ['mariadb', "  $email\n$folder\n", false];

        yield 'not a SQLite exception' => ['sqlite', $email, false];

        yield 'not a PostgreSQL exception' => ['postgres', $folder, false];

        yield 'combined ALTER' => ['mariadb', str_replace(';', ', DROP password_hash;', $email), false];

        yield 'changed type' => ['mariadb', str_replace('254', '255', $email), false];

        yield 'allowed then unexpected' => ['mariadb', $email . "\nDROP TABLE app_user;\n", false];

        yield 'unknown engine' => ['mysql', '', false];
    }

    private function sqliteFixtureCheck(string $path, string $statement): Process
    {
        $process = new Process(
            [PHP_BINARY, \dirname(__DIR__, 5) . '/bin/check/schema-drift.php', 'sqlite'],
            env: ['APP_ENV' => 'test', 'DB' => 'sqlite', 'DATABASE_URL' => 'sqlite:///' . $path],
        );
        $process->setInput($statement);
        $process->run();

        return $process;
    }
}
