<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\RecordsRefused;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\DBAL\Platforms\SQLitePlatform;

/**
 * The columns that the database itself knows, compared with the declarations in both directions (#2600). They come from the catalogue of
 * the engine: nobody has to keep a list, and a type that Doctrine does not know is no obstacle.
 */
final readonly class DatabaseColumns
{
    /**
     * A default that is a plain number or a text in quotes. Everything else, for example a time or a sequence, is never evaluated here. TRUE and
     * FALSE belong to it: SQLite reads `IS NOT TRUE` as a question about truth, and 2 is as true as 1.
     */
    private const string LITERAL = "/^\\(*(?:[-+]?[0-9]+(?:\\.[0-9]+)?|'(?:[^']|'')*')\\)*(?:::[\\w \"\\[\\]()]+)?\\)*$/Di";
    private const string NOTHING = '/^\\(*NULL\\)*(?:::[\\w "\\[\\]()]+)?\\)*$/Di';

    public function __construct(private Connection $db, private CarriedTables $carried, private RecordRows $rows)
    {
    }

    /**
     * Columns that nobody declared and that hold a value of their own: a value that the new installation would not have by itself. A column
     * that is empty or holds its default everywhere loses nothing, and a generated one is computed again.
     *
     * @return array<string, int> `table.column` and the number of rows
     */
    public function undeclared(): array
    {
        $counts = [];

        foreach ($this->known() as $table => $known) {
            foreach (array_diff_key($this->rows->columns($table), array_flip($known)) as $column => $about) {
                $counts[$table . '.' . $column] = $about['generated'] ? 0 : $this->filled($table, $column);
            }
        }

        return array_filter($counts, static fn (int $count): bool => 0 !== $count);
    }

    /** @return list<array{table: string, count: int, reason: string}> columns that a declaration leaves behind, with its reason and the number of values */
    public function left(): array
    {
        $left = [];

        foreach ($this->carried->tables() as $name => $table) {
            // A release can drop such a column, and the reason stays in the declaration until then.
            foreach (array_intersect_key($table->leaves, $this->rows->columns($name)) as $column => $reason) {
                $count = $this->filled($name, $column);

                if ($count > 0) {
                    $left[] = ['table' => $name . '.' . $column, 'count' => $count, 'reason' => $reason];
                }
            }
        }

        return $left;
    }

    /**
     * The other direction. Without this look the first statement would stop with an error of the engine.
     *
     * @throws RecordsRefused
     */
    public function assertDeclared(): void
    {
        $missing = [];

        foreach ($this->carried->tables() as $name => $table) {
            if (!$table->helper) {
                $present = $this->rows->columns($name);
                array_push($missing, ...[] === $present ? [$name] : array_map(static fn (string $column): string => $name . '.' . $column, array_keys(array_diff_key($table->columns, $present))));
            }
        }

        if ([] !== $missing) {
            throw new RecordsRefused('A declaration names what this database does not have: ' . implode(', ', $missing) . '. Run the migrations, or correct the declaration.');
        }
    }

    /**
     * How many rows hold something that a new row would not have by itself. An empty field beside a default is such a value too, and next to a
     * default that is not evaluated here every row counts.
     */
    public function filled(string $table, string $column): int
    {
        $name = $this->db->quoteSingleIdentifier($column);
        $default = $this->default($table, $column);
        $platform = $this->db->getDatabasePlatform();
        // Null-safe and without the rules of a collation, which can take two different texts for one.
        $own = match (true) {
            null === $default                       => $name . ' IS NOT NULL',
            false === $default                      => '1 = 1',
            $platform instanceof SQLitePlatform     => $name . ' COLLATE BINARY IS NOT ' . $default,
            $platform instanceof PostgreSQLPlatform => 'CAST(' . $name . ' AS TEXT) IS DISTINCT FROM CAST(' . $default . ' AS TEXT)',
            default                                 => 'NOT (CAST(' . $name . ' AS BINARY) <=> CAST(' . $default . ' AS BINARY))',
        };

        return (int) $this->db->fetchOne('SELECT COUNT(*) FROM ' . $this->table($table) . ' WHERE ' . $own);
    }

    /** @return string|false|null the default as SQL; null: none, or NULL; false: it is not evaluated here */
    private function default(string $table, string $column): string|false|null
    {
        $about = $this->rows->columns($table)[$column] ?? ['type' => '', 'default' => null];

        return match (true) {
            null === $about['default'], 1 === preg_match(self::NOTHING, $about['default']) => null,
            // A FLOAT of MariaDB prints fewer digits than it holds, so nobody sees here whether it is the default.
            1 === preg_match(self::LITERAL, $about['default']) && ('float' !== $about['type'] || !$this->db->getDatabasePlatform() instanceof AbstractMySQLPlatform) => $about['default'],
            default                                                                                                                                                  => false,
        };
    }

    /** @return array<string, list<string>> the columns of every stored table that a declaration carries, leaves with a reason or translates */
    private function known(): array
    {
        $known = LeftBehind::TRANSLATED;

        foreach ($this->carried->tables() as $name => $table) {
            if (!$table->helper) {
                $known[$name] = [...$known[$name] ?? [], ...array_keys($table->columns), ...array_keys($table->leaves)];
            }
        }

        return $known;
    }

    private function table(string $name): string
    {
        return RecordRows::identifier($name)->toSQL($this->db->getDatabasePlatform());
    }
}
