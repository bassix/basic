<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Tests\Support\WorkerDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class WorkerDatabaseTest extends TestCase
{
    /** @return iterable<string, array{string, string, string}> */
    public static function addresses(): iterable
    {
        yield 'SQLite' => ['sqlite', 'sqlite:///%kernel.project_dir%/var/test.db', 'sqlite:///%kernel.project_dir%/var/test-3.db'];

        yield 'SQLite in memory' => ['sqlite', 'sqlite:///:memory:', 'sqlite:///:memory:'];

        yield 'MariaDB' => ['mariadb', 'mysql://basic:p_test%2Fx@10.0.0.7:3306/basic_test?serverVersion=11.4.0-MariaDB&charset=utf8mb4', 'mysql://basic:p_test%2Fx@10.0.0.7:3306/basic_test_3?serverVersion=11.4.0-MariaDB&charset=utf8mb4'];

        yield 'PostgreSQL without options' => ['postgres', 'postgresql://basic:p@db:5432/basic_test', 'postgresql://basic:p@db:5432/basic_test_3'];

        yield 'a child process of the worker' => ['postgres', 'postgresql://basic:p@db:5432/basic_test_3?charset=utf8', 'postgresql://basic:p@db:5432/basic_test_3?charset=utf8'];
    }

    #[DataProvider('addresses')]
    public function testEveryWorkerGetsItsOwnDatabase(string $engine, string $url, string $expected): void
    {
        self::assertSame($expected, WorkerDatabase::url($engine, $url, '3'));
    }

    /** @return iterable<string, array{string, string}> */
    public static function performanceDatabases(): iterable
    {
        yield 'MariaDB' => ['mariadb', 'mysql://basic:p@db:3306/basic_n3_perf_0a1b2c3d?serverVersion=11.4.0-MariaDB&charset=utf8mb4'];

        yield 'PostgreSQL' => ['postgres', 'postgresql://basic:p@db:5432/basic_n3_perf_0a1b2c3d?serverVersion=17&charset=utf8'];
    }

    #[DataProvider('performanceDatabases')]
    public function testATokenWithoutParaTestKeepsTheDatabase(string $engine, string $url): void
    {
        self::assertSame('3', WorkerDatabase::worker('1', '3'));
        self::assertSame($url, WorkerDatabase::url($engine, $url, WorkerDatabase::worker(false, '123456789')));
    }

    public function testARunWithoutWorkersKeepsItsDatabase(): void
    {
        self::assertSame('postgresql://basic:p@db:5432/basic_test', WorkerDatabase::url('postgres', 'postgresql://basic:p@db:5432/basic_test', ''));
    }

    /** @return iterable<string, array{string}> */
    public static function sharedAddresses(): iterable
    {
        yield 'a database that is not for tests' => ['mysql://basic:p@db:3306/basic?charset=utf8mb4'];

        yield 'the database of another worker' => ['mysql://basic:p@db:3306/basic_test_4'];

        yield 'no database' => ['mysql://basic:p@db:3306'];

        yield 'another database in the options' => ['mysql://basic:p@db:3306/basic_test?charset=utf8mb4&dbname=other'];

        yield 'another server in the options' => ['mysql://basic:p@db:3306/basic_test?host=other'];

        yield 'an encoded name of an option' => ['mysql://basic:p@db:3306/basic_test?%64bname=other'];

        yield 'options without a question mark' => ['mysql://basic:p@db:3306/basic_test&charset=utf8mb4'];

        yield 'the local socket instead of the port' => ['mysql://basic:p@localhost:13306/basic_test'];

        yield 'no port' => ['mysql://basic:p@db:0/basic_test'];

        yield 'a malformed path' => ['mysql://basic:p@db:3306//basic_test'];
    }

    #[DataProvider('sharedAddresses')]
    public function testASharedServerDatabaseIsRefused(string $url): void
    {
        $this->expectException(\RuntimeException::class);

        WorkerDatabase::url('mariadb', $url, '3');
    }
}
