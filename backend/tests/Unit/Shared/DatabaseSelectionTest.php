<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Infrastructure\Config\DatabaseSelection;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class DatabaseSelectionTest extends TestCase
{
    /**
     * @param array<string, string> $env
     */
    #[DataProvider('urls')]
    public function testUrlIsDerivedFromEngine(string $engine, array $env, string $expected): void
    {
        self::assertSame($expected, DatabaseSelection::url($engine, $env, sys_get_temp_dir()));
    }

    /**
     * @return iterable<string, array{string, array<string, string>, string}>
     */
    public static function urls(): iterable
    {
        yield 'mariadb' => [
            'mariadb',
            ['DB_USER' => 'u', 'DB_PASSWORD' => 'p@ss', 'DB_HOST' => 'db', 'DB_NAME' => 'n'],
            'mysql://u:p%40ss@db:3306/n?serverVersion=11.4.0-MariaDB&charset=utf8mb4',
        ];

        yield 'postgres' => [
            'postgres',
            ['PG_USER' => 'u', 'PG_PASSWORD' => 'p', 'PG_HOST' => 'pg', 'PG_NAME' => 'n'],
            'postgresql://u:p@pg:5432/n?serverVersion=17&charset=utf8',
        ];

        yield 'sqlite' => [
            'sqlite',
            ['SQLITE_PATH' => sys_get_temp_dir() . '/basic.sqlite'],
            'sqlite:///' . sys_get_temp_dir() . '/basic.sqlite',
        ];
    }

    public function testEngineDefaultsToSqlite(): void
    {
        self::assertSame('sqlite', DatabaseSelection::engine([]));
    }

    public function testUnknownEngineIsRejected(): void
    {
        $this->expectException(\InvalidArgumentException::class);

        DatabaseSelection::engine(['DB' => 'oracle']);
    }
}
